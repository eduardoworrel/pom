//! Which network a call belongs to (spec 2026-11-28, section 4).
//!
//! A node runs its own network, always on, and one network context per
//! remote membership. Every membership check asks the registry for the
//! context the call names instead of a single process-wide network: a member
//! of network B is not a member for a call made in network A.
//!
//! The call names its network with a [`CallNetwork`] in the request
//! extensions (set from the network header, plan task 2.2). A call that names
//! none belongs to the own network, which is what every older node means:
//! it belongs to a single network.

use crate::memberships::NetworkId;
use crate::network::Network;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock, RwLock};

/// The network a request names. Absent from the extensions means the own
/// network.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CallNetwork(pub NetworkId);

/// The live network contexts of this process.
pub(crate) struct NetworkRegistry {
    own: Arc<Network>,
    remote: RwLock<HashMap<NetworkId, Arc<Network>>>,
}

impl NetworkRegistry {
    pub(crate) fn new(own: Arc<Network>) -> Self {
        Self {
            own,
            remote: RwLock::new(HashMap::new()),
        }
    }

    pub(crate) fn own(&self) -> &Arc<Network> {
        &self.own
    }

    /// Adds (or replaces) a remote membership's context.
    pub(crate) fn insert(&self, id: NetworkId, network: Arc<Network>) {
        self.remote.write().expect("registry lock").insert(id, network);
    }

    /// Removes a remote membership's context; returns it so the caller can
    /// stop it.
    pub(crate) fn remove(&self, id: &NetworkId) -> Option<Arc<Network>> {
        self.remote.write().expect("registry lock").remove(id)
    }

    pub(crate) fn get(&self, id: &NetworkId) -> Option<Arc<Network>> {
        self.remote.read().expect("registry lock").get(id).cloned()
    }

    pub(crate) fn remote_ids(&self) -> Vec<NetworkId> {
        let mut ids: Vec<NetworkId> = self.remote.read().expect("registry lock").keys().cloned().collect();
        ids.sort();
        ids
    }

    /// The context a call belongs to: the network it names, or the own
    /// network when it names none. `None` when it names a network this node
    /// is not (or no longer) a member of; the caller refuses the call.
    pub(crate) fn for_call(&self, named: Option<&CallNetwork>) -> Option<Arc<Network>> {
        match named {
            None => Some(self.own.clone()),
            Some(CallNetwork(id)) => self.get(id),
        }
    }

    /// The same, read from a request's extensions.
    pub(crate) fn for_extensions(&self, extensions: &axum::http::Extensions) -> Option<Arc<Network>> {
        self.for_call(extensions.get::<CallNetwork>())
    }
}

static REGISTRY: OnceLock<Arc<NetworkRegistry>> = OnceLock::new();

/// Set once by the binary, with the own network. A test bench that never
/// sets it keeps the connection key alone (`auth::caller_is_member`).
pub(crate) fn install(registry: Arc<NetworkRegistry>) {
    let _ = REGISTRY.set(registry);
}

pub(crate) fn get() -> Option<&'static Arc<NetworkRegistry>> {
    REGISTRY.get()
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn network(node: &str) -> Arc<Network> {
        Arc::new(
            Network::testkit(node.into(), format!("{node}-pk"), vec![], None, None)
                .await
                .unwrap(),
        )
    }

    #[tokio::test]
    async fn a_call_naming_no_network_belongs_to_the_own_network() {
        let own = network("own").await;
        let registry = NetworkRegistry::new(own.clone());
        assert!(Arc::ptr_eq(&registry.for_call(None).unwrap(), &own));
    }

    #[tokio::test]
    async fn a_call_names_its_remote_network_and_nothing_else() {
        let own = network("own").await;
        let b = network("in-b").await;
        let registry = NetworkRegistry::new(own.clone());
        let b_id = NetworkId::new("b");
        registry.insert(b_id.clone(), b.clone());
        let named = CallNetwork(b_id.clone());
        assert!(Arc::ptr_eq(&registry.for_call(Some(&named)).unwrap(), &b));
        // A network this node is not a member of names no context.
        assert!(registry.for_call(Some(&CallNetwork(NetworkId::new("c")))).is_none());
        // After leaving, the network names nothing any more.
        assert!(registry.remove(&b_id).is_some());
        assert!(registry.for_call(Some(&named)).is_none());
        assert!(registry.remote_ids().is_empty());
    }

    #[tokio::test]
    async fn the_extensions_carry_the_named_network() {
        let own = network("own").await;
        let b = network("in-b").await;
        let registry = NetworkRegistry::new(own.clone());
        registry.insert(NetworkId::new("b"), b.clone());
        let mut extensions = axum::http::Extensions::new();
        assert!(Arc::ptr_eq(&registry.for_extensions(&extensions).unwrap(), &own));
        extensions.insert(CallNetwork(NetworkId::new("b")));
        assert!(Arc::ptr_eq(&registry.for_extensions(&extensions).unwrap(), &b));
    }
}
