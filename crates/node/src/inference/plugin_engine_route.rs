//! The routes a plugin's inference service declares beyond generation.
//!
//! An engine that is not a text generator (a classifier, an embedder, a
//! decision engine) lists the routes it serves in its `host.services` entry
//! (`routes`, `plugin_services::EngineRoute`). The gateway lets a client call
//! one of them:
//!
//! ```text
//! POST /v1/engines/:code/*path     {"model": "...", ...}
//! ```
//!
//! The gateway reads the `model` field of the body and nothing else. It
//! authenticates the caller with the same local API keys as the rest of `/v1`,
//! finds the machine that serves that model, checks that the model is served
//! by plugin `code` and that its service declares `path`, and hands the body,
//! unchanged, to the engine's loopback server at `POST /pom/route/<path>`. The
//! engine's status and `content-type` come back with its body, streamed. When
//! the client goes away the request to the engine is dropped.
//!
//! A model on another machine is reached through `POST
//! /api/internal/plugins/:code/engine/route/*path` on that machine
//! ([`internal_route`], signed like every node-to-node call), which checks the
//! path against its own service and posts it to its own engine; the gateway
//! posts it only to a machine that announces `engine/plugin-routes-v1`.
//!
//! The gateway does not understand the body, so it cannot count tokens: the
//! request audit records the route, model, machine, status, bytes and
//! duration, and the quota check counts one request (`quota::admit`, no
//! prompt).

use crate::gateway::GatewayState;
use axum::body::{Body, Bytes};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use futures::Stream;
use serde::Deserialize;
use serde_json::json;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Instant;

/// The only field of the body this node reads.
#[derive(Deserialize)]
struct ModelOnly {
    model: Option<String>,
}

fn error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        axum::Json(json!({"error": {
            "message": message.into(),
            "type": "invalid_request_error",
            "code": code,
        }})),
    )
        .into_response()
}

/// Whether plugin `code` declares `path` as a route of an inference service of
/// this machine.
pub(crate) async fn declares(state: &GatewayState, code: &str, path: &str) -> bool {
    crate::plugin_services::node_services(&state.plugins)
        .await
        .iter()
        .any(|service| {
            service.plugin_code == code
                && service.kind == "inference"
                && service.routes.iter().any(|route| route.path == path)
        })
}

/// A request that went in: what the audit needs to write it down when it ends,
/// whichever way it ends.
struct Call {
    state: GatewayState,
    begin: crate::reqlog::AuditRequest,
    started: Instant,
}

impl Call {
    /// Ends the request with a refusal, and records it.
    fn reject(self, status: StatusCode, code: &str, message: String) -> Response {
        let completion = crate::reqlog::AuditCompletion {
            completed_at: chrono::Utc::now().to_rfc3339(),
            result: None,
            telemetry: None,
            timings: None,
            source: "none".into(),
            hops: Vec::new(),
            prompt_tokens: None,
            completion_tokens: None,
            duration_ms: Some(self.started.elapsed().as_millis() as u64),
            status: crate::reqlog::AuditStatus::Error,
            error: Some(message.clone()),
        };
        crate::gateway::record_finished(&self.state, self.begin, completion);
        error(status, code, message)
    }
}

/// The engine's answer on its way to the client. It counts what passes, and
/// writes the request to the audit when the stream ends or is dropped.
struct Relayed {
    inner: Pin<Box<dyn Stream<Item = Result<Bytes, reqwest::Error>> + Send>>,
    call: Option<Call>,
    node_id: String,
    code: String,
    upstream_status: u16,
    bytes_in: u64,
    bytes_out: u64,
    finished: bool,
    failure: Option<String>,
    /// Counts the request on the serving machine's load until the stream ends.
    _load: crate::pipeline::LoadGuard,
}

impl Unpin for Relayed {}

impl Stream for Relayed {
    type Item = Result<Bytes, reqwest::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = &mut *self;
        match this.inner.as_mut().poll_next(cx) {
            Poll::Ready(Some(Ok(chunk))) => {
                this.bytes_out += chunk.len() as u64;
                Poll::Ready(Some(Ok(chunk)))
            }
            Poll::Ready(Some(Err(error))) => {
                this.failure = Some(format!("the engine's answer broke: {error}"));
                this.finished = true;
                Poll::Ready(Some(Err(error)))
            }
            Poll::Ready(None) => {
                this.finished = true;
                Poll::Ready(None)
            }
            Poll::Pending => Poll::Pending,
        }
    }
}

impl Drop for Relayed {
    fn drop(&mut self) {
        let Some(call) = self.call.take() else {
            return;
        };
        let answered_ok = (200..300).contains(&self.upstream_status);
        let (status, error) = match (&self.failure, self.finished) {
            (Some(failure), _) => (crate::reqlog::AuditStatus::Error, Some(failure.clone())),
            (None, false) => (
                crate::reqlog::AuditStatus::Abandoned,
                Some("the client disconnected before the end".to_owned()),
            ),
            (None, true) if !answered_ok => (
                crate::reqlog::AuditStatus::Error,
                Some(format!("the engine answered {}", self.upstream_status)),
            ),
            (None, true) => (crate::reqlog::AuditStatus::Ok, None),
        };
        let duration_ms = call.started.elapsed().as_millis() as u64;
        let completion = crate::reqlog::AuditCompletion {
            completed_at: chrono::Utc::now().to_rfc3339(),
            result: None,
            telemetry: Some(json!({
                "kind": "engine_route",
                "bytes_in": self.bytes_in,
                "bytes_out": self.bytes_out,
                "upstream_status": self.upstream_status,
                "node_id": self.node_id,
            })),
            timings: None,
            source: format!("plugin/{}", self.code),
            hops: vec![self.node_id.clone()],
            prompt_tokens: None,
            completion_tokens: None,
            duration_ms: Some(duration_ms),
            status,
            error,
        };
        crate::gateway::record_finished(&call.state, call.begin, completion);
    }
}

/// `POST /v1/engines/:code/*path`.
pub(crate) async fn engine_route(
    auth: crate::auth::ApiKeyAuth,
    State(state): State<GatewayState>,
    Path((code, path)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    let path = path.trim_start_matches('/').to_owned();
    if !crate::plugin_engine::valid_code(&code) || !crate::plugin_services::valid_route_path(&path)
    {
        return error(
            StatusCode::NOT_FOUND,
            "unknown_route",
            "this engine route does not exist",
        );
    }
    let requested = match serde_json::from_slice::<ModelOnly>(&body) {
        Ok(ModelOnly { model: Some(model) }) if !model.is_empty() => model,
        Ok(_) => {
            return error(
                StatusCode::BAD_REQUEST,
                "model_required",
                "'model' is required",
            )
        }
        Err(_) => {
            return error(
                StatusCode::BAD_REQUEST,
                "invalid_json",
                "the request body is not a JSON object",
            )
        }
    };
    let (model, head) = match crate::openai::resolve_model_and_head(&state, requested, None).await {
        Ok(resolved) => resolved,
        Err(refusal) => return refusal.response(),
    };
    let caller = auth.into_caller();
    let route = format!("/v1/engines/{code}/{path}");
    let call = Call {
        state: state.clone(),
        begin: crate::reqlog::AuditRequest {
            id: uuid::Uuid::new_v4().simple().to_string(),
            received_at: chrono::Utc::now().to_rfc3339(),
            route,
            model: model.clone(),
            caller: caller.clone(),
            entry_node_id: state.network.node_id.clone(),
            prompt: String::new(),
            request_details: json!({
                "kind": "engine_route",
                "plugin": code,
                "path": path,
                "bytes_in": body.len(),
            }),
        },
        started: Instant::now(),
    };
    let plan =
        match crate::gateway::resolve_plan_for_model_from_head(&state, &model, head.as_deref())
            .await
        {
            Ok(plan) => plan,
            Err(message) => return call.reject(StatusCode::NOT_FOUND, "model_not_served", message),
        };
    if crate::plugin_engine::plugin_of_plan(&plan).as_deref() != Some(code.as_str()) {
        return call.reject(
            StatusCode::CONFLICT,
            "engine_mismatch",
            format!("the model '{model}' is not served by the engine of plugin '{code}'"),
        );
    }
    let Some(step) = plan.steps.last() else {
        return call.reject(
            StatusCode::NOT_FOUND,
            "model_not_served",
            "empty plan".into(),
        );
    };
    if let Some(denial) =
        crate::quota::admit(&state, &caller, "", 0, &json!({"kind": "engine_route"})).await
    {
        let message = denial.message.clone();
        return denial.decorate(call.reject(StatusCode::TOO_MANY_REQUESTS, "quota", message));
    }
    state.runtime.note_request();
    let node_id = step.node_id.clone();
    // In flight on the serving machine until the stream ends: the dashboard and the planner's queue read it.
    let load = state.loads.acquire(&node_id).await;
    let bytes_in = body.len() as u64;
    let mut local = true;
    let response = if node_id == state.network.node_id {
        if !declares(&state, &code, &path).await {
            return call.reject(
                StatusCode::NOT_FOUND,
                "route_not_declared",
                format!("the engine of plugin '{code}' declares no route '{path}'"),
            );
        }
        match crate::plugin_engine::post_local(
            &state.plugins,
            &code,
            &format!("route/{path}"),
            body.to_vec(),
        )
        .await
        {
            Ok(response) => response,
            Err(message) => {
                return call.reject(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "engine_unavailable",
                    message,
                )
            }
        }
    } else {
        // The machine that serves the model is another one: its own node checks the route and posts it.
        let Some(peer) = state
            .all_peers()
            .await
            .into_iter()
            .find(|peer| peer.node_id == node_id)
        else {
            return call.reject(
                StatusCode::SERVICE_UNAVAILABLE,
                "engine_unavailable",
                format!("the machine serving this model ({node_id}) is not reachable"),
            );
        };
        if !peer
            .inference_frame_capabilities
            .iter()
            .any(|cap| cap == crate::plugin_engine::ROUTES_CAPABILITY)
        {
            return call.reject(
                StatusCode::CONFLICT,
                "engine_routes_unsupported",
                format!(
                    "the machine serving this model ({node_id}) runs a POM that does not take engine routes"
                ),
            );
        }
        match state
            .control_post_bytes(
                &peer,
                &format!("/api/internal/plugins/{code}/engine/route/{path}"),
                body.to_vec(),
                crate::plugin_engine::GENERATION_TIMEOUT,
            )
            .await
        {
            Ok(response) => {
                local = false;
                response
            }
            Err(error) => {
                return call.reject(
                    StatusCode::BAD_GATEWAY,
                    "engine_unavailable",
                    format!("the machine serving this model did not answer: {error}"),
                )
            }
        }
    };
    relay(response, call, node_id, code, bytes_in, load, local)
}

/// The engine's answer as the client's: its status and `content-type`, its body streamed.
fn relay(
    response: reqwest::Response,
    call: Call,
    node_id: String,
    code: String,
    bytes_in: u64,
    load: crate::pipeline::LoadGuard,
    local: bool,
) -> Response {
    let status =
        StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let upstream_status = response.status().as_u16();
    // A request this machine's engine serves is in flight here; a remote one is counted on its machine.
    let inner: Pin<Box<dyn Stream<Item = Result<Bytes, reqwest::Error>> + Send>> = if local {
        Box::pin(crate::engine_telemetry::track(
            &code,
            response.bytes_stream(),
        ))
    } else {
        Box::pin(response.bytes_stream())
    };
    let stream = Relayed {
        upstream_status,
        inner,
        call: Some(call),
        node_id,
        code,
        bytes_in,
        bytes_out: 0,
        finished: false,
        failure: None,
        _load: load,
    };
    let mut builder = Response::builder().status(status);
    if let Some(content_type) = content_type {
        builder = builder.header(axum::http::header::CONTENT_TYPE, content_type);
    }
    builder.body(Body::from_stream(stream)).unwrap_or_else(|_| {
        error(
            StatusCode::BAD_GATEWAY,
            "stream",
            "the engine's answer could not be relayed",
        )
    })
}

/// `POST /api/internal/plugins/:code/engine/route/*path`: a gateway of this network posts a route of this node's
/// plugin engine (`engine_route`, on another machine). Only a signed call from a live peer gets through; this node
/// is the one that knows what its service declares, so it checks `path` itself, then posts the body unchanged to
/// the engine and streams the answer back with its status and `content-type`. The gateway audits the request.
pub(crate) async fn internal_route(
    auth: crate::auth::InternalNodeAuth,
    State(state): State<GatewayState>,
    Path((code, path)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    if let Err(response) = crate::plugin_engine::check_peer_call(&auth, &state, &code).await {
        return response;
    }
    if body.len() > crate::plugin_engine::MAX_GENERATION_BODY {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "body_too_large",
            "body too large",
        );
    }
    let path = path.trim_start_matches('/');
    if !crate::plugin_services::valid_route_path(path) || !declares(&state, &code, path).await {
        return error(
            StatusCode::NOT_FOUND,
            "route_not_declared",
            format!("the engine of plugin '{code}' declares no route '{path}'"),
        );
    }
    // The gateway that took the request marked only its own runtime; without this the serving node counts none of
    // its work and unloads mid-session.
    state.runtime.note_request();
    let response = match crate::plugin_engine::post_local(
        &state.plugins,
        &code,
        &format!("route/{path}"),
        body.to_vec(),
    )
    .await
    {
        Ok(response) => response,
        Err(message) => {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "engine_unavailable",
                message,
            )
        }
    };
    let status =
        StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let stream = crate::engine_telemetry::track(&code, response.bytes_stream());
    let mut builder = Response::builder().status(status);
    if let Some(content_type) = content_type {
        builder = builder.header(axum::http::header::CONTENT_TYPE, content_type);
    }
    builder.body(Body::from_stream(stream)).unwrap_or_else(|_| {
        error(
            StatusCode::BAD_GATEWAY,
            "stream",
            "the engine's answer could not be relayed",
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::ApiKeyAuth;
    use crate::gateway::testkit;

    async fn call(state: &GatewayState, code: &str, path: &str, body: &'static str) -> Response {
        engine_route(
            ApiKeyAuth::for_test(crate::reqlog::Caller::operator()),
            State(state.clone()),
            Path((code.to_owned(), path.to_owned())),
            Bytes::from_static(body.as_bytes()),
        )
        .await
    }

    fn serving(node_id: &str, model: &str, capabilities: &[&str]) -> crate::network::PeerInfo {
        let mut peer = testkit::peer(node_id, node_id, 8080);
        peer.model = model.into();
        peer.deploy_id = "d-aaaaaaaa".into();
        peer.total_layers = 1;
        peer.start_layer = 0;
        peer.end_layer = 0;
        peer.inference_port = Some(9);
        peer.inference_frame_capabilities = capabilities.iter().map(|c| c.to_string()).collect();
        peer
    }

    #[tokio::test]
    async fn a_path_that_is_not_a_route_is_not_found() {
        let state = testkit::state_with("eu", vec![]).await;
        for path in ["", "../x", "a//b", "A", "a/./b"] {
            let response = call(&state, "s1s2", path, r#"{"model":"m"}"#).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path:?}");
        }
        let response = call(&state, "Not A Code", "decide", r#"{"model":"m"}"#).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn the_body_needs_a_model() {
        let state = testkit::state_with("eu", vec![]).await;
        for body in [r#"{}"#, r#"{"model":""}"#, r#"{"model":3}"#, "not json"] {
            let response = call(&state, "s1s2", "decide", body).await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{body}");
        }
    }

    #[tokio::test]
    async fn a_model_nobody_serves_is_not_found() {
        let state = testkit::state_with("eu", vec![]).await;
        let response = call(&state, "s1s2", "decide", r#"{"model":"nao-existe"}"#).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = testkit::body_of(response).await;
        assert!(body["error"]["message"]
            .as_str()
            .unwrap()
            .contains("nao-existe"));
    }

    #[tokio::test]
    async fn a_model_another_engine_serves_is_a_conflict() {
        let peer = serving("gpu", "qwen3:8b", &[crate::pipeline::CAP_FRAME_BATCH]);
        let state = testkit::state_with("eu", vec![peer]).await;
        let response = call(&state, "s1s2", "decide", r#"{"model":"qwen3:8b"}"#).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        // the engine of another plugin is no better
        let other = serving("gpu2", "m2", &["engine/plugin-v1:strata"]);
        let state = testkit::state_with("eu", vec![other]).await;
        let response = call(&state, "s1s2", "decide", r#"{"model":"m2"}"#).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn a_machine_that_cannot_take_routes_is_not_called() {
        // a peer that serves the model with the engine but does not announce `engine/plugin-routes-v1`
        let peer = serving("gpu", "m", &["engine/plugin-v1:s1s2"]);
        let state = testkit::state_with("eu", vec![peer]).await;
        let response = call(&state, "s1s2", "decide", r#"{"model":"m"}"#).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let body = testkit::body_of(response).await;
        assert_eq!(body["error"]["code"], "engine_routes_unsupported");
    }

    #[tokio::test]
    async fn a_peer_call_without_a_signature_is_refused() {
        let state = testkit::state_with("eu", vec![]).await;
        let response = internal_route(
            crate::auth::InternalNodeAuth { principal: None },
            State(state),
            Path(("s1s2".into(), "decide".into())),
            Bytes::from_static(b"{}"),
        )
        .await;
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
}
