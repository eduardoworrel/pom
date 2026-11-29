//! The `tools` section of a plugin's release manifest: the MCP tools the
//! plugin offers to agents. Design:
//! `docs/superpowers/specs/2026-11-29-plugin-tools-mcp-design.md`.
//!
//! A manifest without the section declares no tools (`Option<PluginTools>` is
//! `None`). The node refuses a section that fails [`PluginTools::validate`]
//! before it installs the release.
use serde::{Deserialize, Serialize};

/// At most this many tools per plugin.
pub const MAX_PLUGIN_TOOLS: usize = 16;
/// At most this many characters in the section's summary.
pub const MAX_TOOLS_SUMMARY_CHARS: usize = 200;
/// At most this many bytes in a tool name.
pub const MAX_TOOL_NAME_BYTES: usize = 48;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginTools {
    /// One line shown before install: what the tools do together.
    pub summary: String,
    pub list: Vec<PluginTool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginTool {
    /// `[a-z][a-z0-9_]{0,47}`, unique within the plugin.
    pub name: String,
    pub description: String,
    /// A JSON Schema whose root is an object.
    pub input_schema: serde_json::Value,
    /// The tool changes or deletes something the operator may care about.
    #[serde(default)]
    pub destructive: bool,
}

impl PluginTools {
    /// The limits a node enforces before it accepts a manifest.
    pub fn validate(&self) -> Result<(), String> {
        if self.summary.chars().count() > MAX_TOOLS_SUMMARY_CHARS {
            return Err(format!(
                "tools.summary is longer than {MAX_TOOLS_SUMMARY_CHARS} characters"
            ));
        }
        if self.list.len() > MAX_PLUGIN_TOOLS {
            return Err(format!("tools.list has more than {MAX_PLUGIN_TOOLS} tools"));
        }
        let mut seen = std::collections::BTreeSet::new();
        for tool in &self.list {
            if !valid_tool_name(&tool.name) {
                return Err(format!("invalid tool name: {}", tool.name));
            }
            if !seen.insert(tool.name.as_str()) {
                return Err(format!("duplicate tool name: {}", tool.name));
            }
            if !tool.input_schema.is_object() {
                return Err(format!(
                    "tool {} input_schema must be a JSON object",
                    tool.name
                ));
            }
        }
        Ok(())
    }
}

fn valid_tool_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_TOOL_NAME_BYTES
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn section() -> serde_json::Value {
        json!({
            "summary": "Search and manage notes",
            "list": [
                {"name": "search_notes", "description": "Find notes",
                 "input_schema": {"type": "object", "properties": {"q": {"type": "string"}}}},
                {"name": "delete_note", "description": "Delete a note",
                 "input_schema": {"type": "object"}, "destructive": true}
            ]
        })
    }

    fn parse(value: serde_json::Value) -> PluginTools {
        serde_json::from_value(value).expect("parses")
    }

    #[test]
    fn a_valid_section_parses_and_validates() {
        let tools = parse(section());
        assert_eq!(tools.list.len(), 2);
        assert!(!tools.list[0].destructive, "destructive defaults to false");
        assert!(tools.list[1].destructive);
        tools.validate().expect("valid");
    }

    #[test]
    fn validate_refuses_a_bad_name() {
        let mut value = section();
        value["list"][0]["name"] = json!("Bad-Name");
        assert_eq!(
            parse(value).validate(),
            Err("invalid tool name: Bad-Name".to_owned())
        );
    }

    #[test]
    fn a_name_is_at_most_48_characters() {
        let mut value = section();
        value["list"][0]["name"] = json!("a".repeat(48));
        parse(value).validate().expect("48 is the limit");
        let mut value = section();
        value["list"][0]["name"] = json!("a".repeat(49));
        assert!(parse(value).validate().is_err());
    }

    #[test]
    fn validate_refuses_a_duplicate_name() {
        let mut value = section();
        value["list"][1]["name"] = json!("search_notes");
        assert!(parse(value).validate().unwrap_err().contains("duplicate"));
    }

    #[test]
    fn validate_refuses_a_long_summary() {
        let mut value = section();
        value["summary"] = json!("x".repeat(201));
        assert!(parse(value).validate().is_err());
        let mut value = section();
        value["summary"] = json!("x".repeat(200));
        parse(value).validate().expect("200 is the limit");
    }

    #[test]
    fn validate_refuses_a_non_object_schema() {
        let mut value = section();
        value["list"][0]["input_schema"] = json!("string");
        assert!(parse(value).validate().unwrap_err().contains("input_schema"));
    }

    #[test]
    fn validate_refuses_more_than_sixteen_tools() {
        let list: Vec<_> = (0..17)
            .map(|index| {
                json!({"name": format!("tool_{index}"), "description": "d",
                       "input_schema": {"type": "object"}})
            })
            .collect();
        let tools = parse(json!({"summary": "s", "list": list}));
        assert!(tools.validate().is_err());
        let tools = PluginTools { list: tools.list[..16].to_vec(), ..tools };
        tools.validate().expect("16 is the limit");
    }
}
