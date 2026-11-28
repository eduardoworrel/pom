//! Admin delegation: what an admin does from its own dashboard on a worker
//! whose operator delegated its management (`Config.admin_delegated`).
//!
//! The admin's interface calls its **own** node, naming the machine with
//! `?node_id=`; [`forward_layer`] here re-sends the call to that machine,
//! signed by this node, and hands the answer back unchanged. Model downloads
//! already forward themselves (`model_provider_backend`); this layer covers the
//! plugin surface (`/api/ui/plugins`, `/api/ui/plugin-catalog`).
//!
//! Nothing here decides who may do what: the worker does, in its own gate
//! (`webui::node_to_node_scope`). A worker that did not delegate refuses the
//! forwarded call as `local_operator_only`, a delegated one takes it from any
//! admin of the trust chain. A plugin's own interface (its proxied web app,
//! assets and event stream) is not forwarded: it is opened on the worker.

use crate::gateway::GatewayState;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;
use std::time::Duration;

/// A plugin install builds or downloads a release; give it room.
const FORWARD_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_BODY: usize = 16 << 20;

/// Whether `path` is a management call of the plugin surface that this node
/// forwards. A plugin's own interface stays on the machine that runs it.
pub(crate) fn forwards(path: &str) -> bool {
    let plugin_surface = path == "/api/ui/plugins"
        || path.starts_with("/api/ui/plugins/")
        || path == "/api/ui/plugin-catalog"
        || path.starts_with("/api/ui/plugin-catalog/");
    let interface = path.contains("/proxy")
        || path.contains("/assets/")
        || path == "/api/ui/plugins/events"
        || path == "/api/ui/plugins/ui";
    plugin_surface && !interface
}

/// The query without its `node_id` pair, and the `node_id` it named.
pub(crate) fn split_target(query: Option<&str>) -> (Option<String>, String) {
    let mut target = None;
    let mut rest = Vec::new();
    for pair in query
        .unwrap_or_default()
        .split('&')
        .filter(|p| !p.is_empty())
    {
        match pair.split_once('=') {
            Some(("node_id", value)) => {
                let value = value.trim();
                if !value.is_empty() {
                    target = Some(value.to_string());
                }
            }
            _ => rest.push(pair),
        }
    }
    (target, rest.join("&"))
}

fn refuse(status: StatusCode, code: &str, message: String) -> Response {
    (
        status,
        Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}

/// Re-sends a plugin call that names another machine (`?node_id=`) to it.
/// Only a call of this node's own operator is forwarded: one another node
/// signed runs here, so a request is never relayed twice.
pub(crate) async fn forward_layer(
    State(state): State<GatewayState>,
    request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path().to_owned();
    if !forwards(&path) {
        return next.run(request).await;
    }
    let (target, rest) = split_target(request.uri().query());
    let Some(target) = target.filter(|id| *id != state.network.node_id) else {
        return next.run(request).await;
    };
    let from_node = request
        .headers()
        .contains_key(crate::auth::CONTROL_SIGNATURE_HEADER)
        || request
            .headers()
            .contains_key(crate::auth::INTERNAL_NODE_REQUEST_HEADER);
    if from_node {
        return next.run(request).await;
    }
    let Some(peer) = state
        .all_peers()
        .await
        .into_iter()
        .find(|peer| peer.node_id == target)
    else {
        return refuse(
            StatusCode::NOT_FOUND,
            "node_not_found",
            "that machine is not in the network".into(),
        );
    };
    let method = match reqwest::Method::from_bytes(request.method().as_str().as_bytes()) {
        Ok(method) => method,
        Err(_) => return next.run(request).await,
    };
    let body = match axum::body::to_bytes(request.into_body(), MAX_BODY).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return refuse(
                StatusCode::PAYLOAD_TOO_LARGE,
                "body_too_large",
                "the request is too large to forward".into(),
            )
        }
    };
    let forwarded_path = if rest.is_empty() {
        path
    } else {
        format!("{path}?{rest}")
    };
    let body = (!body.is_empty() || method != reqwest::Method::GET).then(|| body.to_vec());
    let answer = match state
        .control_call(&peer, method, &forwarded_path, body, FORWARD_TIMEOUT)
        .await
    {
        Ok(answer) => answer,
        Err(error) => {
            return refuse(
                StatusCode::BAD_GATEWAY,
                "node_unreachable",
                format!("could not reach that machine: {error:#}"),
            )
        }
    };
    let status = StatusCode::from_u16(answer.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = answer
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/json")
        .to_string();
    let bytes = answer.bytes().await.unwrap_or_default();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(bytes))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plugin_management_is_forwarded() {
        assert!(forwards("/api/ui/plugins"));
        assert!(forwards("/api/ui/plugins/activate"));
        assert!(forwards("/api/ui/plugins/github-repositories/abc/install"));
        assert!(forwards("/api/ui/plugins/base/preferences"));
        assert!(forwards("/api/ui/plugin-catalog"));
        assert!(!forwards("/api/ui/plugins/base/proxy/index.html"));
        assert!(!forwards("/api/ui/plugins/base/assets/app.js"));
        assert!(!forwards("/api/ui/plugins/events"));
        assert!(!forwards("/api/ui/plugins/ui"));
        assert!(!forwards("/api/ui/pluginsx"));
        assert!(!forwards("/api/ui/model-provider/downloads"));
    }

    #[test]
    fn the_target_leaves_the_forwarded_query() {
        assert_eq!(split_target(None), (None, String::new()));
        assert_eq!(
            split_target(Some("node_id=abc&x=1")),
            (Some("abc".into()), "x=1".into())
        );
        assert_eq!(split_target(Some("node_id=&x=1")), (None, "x=1".into()));
    }
}
