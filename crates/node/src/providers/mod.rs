//! Commercial model providers (OpenAI, Anthropic, ...) next to the POM
//! network's models: per-owner API keys sealed with the node key, their
//! models as `<model>@<provider>` in `/v1/models`, requests sent from this
//! node only and never logged, and a fallback model for when POM serves
//! none. Spec: `docs/superpowers/specs/2026-12-03-model-providers-design.md`.

pub(crate) mod catalog;
pub(crate) mod store;

pub(crate) use catalog::{provider, ProviderInfo, PROVIDERS};
pub(crate) use store::{ProviderEntry, ProviderStore};
