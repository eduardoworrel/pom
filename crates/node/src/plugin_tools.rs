//! The MCP tools plugins declare in their release manifest: the registry the
//! node's MCP server lists from, and the forwarding of a call to the plugin's
//! `rpc.tools.call` operation. A tool is exposed as `<plugin_code>.<name>`.

use std::time::Duration;

use enterprise_protocol::PluginTool;
use serde_json::{json, Value};

use crate::gateway::GatewayState;
use crate::plugins::PluginManager;

/// What one active plugin offers.
pub(crate) struct ToolGroup {
    pub code: String,
    pub summary: String,
    pub tools: Vec<PluginTool>,
}

/// Who asks: the profile the node resolved for the caller and, when another
/// plugin makes the call, its code.
pub(crate) struct Caller {
    pub profile: String,
    pub plugin: Option<String>,
}

#[derive(Debug, PartialEq)]
pub(crate) enum ToolError {
    NotFound,
    NotRunning,
    Timeout,
    Failed(String),
}

/// The longest a tool call may take.
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
/// The largest serialized `content` a call may return.
pub(crate) const MAX_RESULT_BYTES: usize = 1024 * 1024;

/// The active plugins that declare tools, sorted by code.
pub(crate) async fn groups(plugins: &PluginManager) -> Vec<ToolGroup> {
    plugins
        .active_tools()
        .await
        .into_iter()
        .filter(|(_, declared)| !declared.list.is_empty())
        .map(|(code, declared)| ToolGroup {
            code,
            summary: declared.summary,
            tools: declared.list,
        })
        .collect()
}

pub(crate) async fn call(
    state: &GatewayState,
    full_name: &str,
    arguments: Value,
    caller: Caller,
) -> Result<Vec<Value>, ToolError> {
    call_plugins(&state.plugins, full_name, arguments, caller).await
}

pub(crate) async fn call_plugins(
    plugins: &PluginManager,
    full_name: &str,
    arguments: Value,
    caller: Caller,
) -> Result<Vec<Value>, ToolError> {
    // Plugin codes contain no '.', so the first one ends the code.
    let (code, name) = full_name.split_once('.').ok_or(ToolError::NotFound)?;
    let declared = groups(plugins)
        .await
        .into_iter()
        .find(|group| group.code == code)
        .filter(|group| group.tools.iter().any(|tool| tool.name == name))
        .ok_or(ToolError::NotFound)?;
    drop(declared);
    let status = plugins.status(code).await.ok_or(ToolError::NotFound)?;
    if !status.running {
        // An on-demand plugin starts for the call.
        if plugins.open_on_demand(code).await.is_err() {
            return Err(ToolError::NotRunning);
        }
    }
    let mut query = json!({
        "params": { "name": name, "arguments": arguments },
        "profile": caller.profile,
    });
    if let Some(plugin) = caller.plugin {
        query["caller_plugin"] = json!(plugin);
    }
    let reply = tokio::time::timeout(
        CALL_TIMEOUT,
        plugins.query_audit(code, "rpc.tools.call", query),
    )
    .await
    .map_err(|_| ToolError::Timeout)?
    .ok_or_else(|| ToolError::Failed("the plugin did not answer the call".into()))?;
    content_of(reply)
}

/// `{content: [..], is_error?}` passes through; any other reply is one text block.
fn content_of(reply: Value) -> Result<Vec<Value>, ToolError> {
    let (content, is_error) = match &reply {
        Value::Object(object) if object.get("content").is_some_and(Value::is_array) => (
            object["content"].as_array().cloned().unwrap_or_default(),
            object
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        ),
        other => {
            let text = match other {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            (vec![json!({ "type": "text", "text": text })], false)
        }
    };
    let size = serde_json::to_vec(&content).map(|bytes| bytes.len()).unwrap_or(0);
    if size > MAX_RESULT_BYTES {
        return Err(ToolError::Failed(format!(
            "the tool result is larger than {MAX_RESULT_BYTES} bytes"
        )));
    }
    if is_error {
        let text = content
            .iter()
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n");
        return Err(ToolError::Failed(text));
    }
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_json_reply_becomes_one_text_block() {
        let content = content_of(json!({"sent": true})).expect("content");
        assert_eq!(content, vec![json!({"type": "text", "text": "{\"sent\":true}"})]);
    }

    #[test]
    fn a_content_reply_passes_through_and_is_error_fails() {
        let blocks = json!([{"type": "text", "text": "hi"}]);
        assert_eq!(
            content_of(json!({"content": blocks})).expect("content"),
            blocks.as_array().cloned().unwrap()
        );
        assert_eq!(
            content_of(json!({"content": blocks, "is_error": true})),
            Err(ToolError::Failed("hi".into()))
        );
    }

    #[test]
    fn a_reply_over_1_mib_is_an_error() {
        let big = "x".repeat(MAX_RESULT_BYTES + 1);
        assert!(matches!(
            content_of(json!({"content": [{"type": "text", "text": big}]})),
            Err(ToolError::Failed(_))
        ));
    }
}
