//! Remote memberships: the networks this node belongs to besides its own
//! (`docs/superpowers/specs/2026-11-28-multi-network-membership-design.md`).
//!
//! The node's own network is always on and keeps living in the top-level
//! fields of `Config` (`network`, `connection_key`, the trust document at
//! `config::admin_trust_path()`). Every other network the node joined, as a
//! visitor or as a worker, is one [`RemoteMembership`] in
//! `Config.memberships`, with its trust chain cached under
//! `<project_root>/networks/<network_id>/`.
//!
//! A network is named by its [`NetworkId`]: the fingerprint of its trust
//! anchor, which survives principal transfers. Names are only for display and
//! may collide.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// A network's stable identity: its trust anchor's fingerprint.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct NetworkId(pub String);

impl NetworkId {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The short form the interface appends to a name that collides.
    pub fn short(&self) -> &str {
        let end = self.0.char_indices().nth(4).map(|(i, _)| i).unwrap_or(self.0.len());
        &self.0[..end]
    }

    /// The network of a trust document.
    pub(crate) fn of_document(document: &crate::admin_trust::AdminTrustDocument) -> Self {
        Self(document.anchor.fingerprint.clone())
    }
}

impl std::fmt::Display for NetworkId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// The role a remote network admitted this node with. The own network has no
/// such role: there the trust chain decides (principal or admin).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RemoteRole {
    Visitor,
    Worker,
}

impl RemoteRole {
    pub fn profile(self) -> crate::profile::NodeProfile {
        match self {
            Self::Visitor => crate::profile::NodeProfile::Visitor,
            Self::Worker => crate::profile::NodeProfile::Worker,
        }
    }

    pub fn from_profile(profile: crate::profile::NodeProfile) -> Option<Self> {
        match profile {
            crate::profile::NodeProfile::Visitor => Some(Self::Visitor),
            crate::profile::NodeProfile::Worker => Some(Self::Worker),
            crate::profile::NodeProfile::Admin => None,
        }
    }
}

/// What a remote worker membership may take of this machine. `None` is no
/// limit beyond what the own network leaves free.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MembershipQuotas {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vram_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disk_bytes: Option<u64>,
}

/// The files a remote membership brought to this machine (plan task 5.3):
/// `networks/<id>/files.json`. A file a remote admin downloads is tagged
/// with its network; the tag decides who may delete it and what counts
/// against that network's disk quota. Leaving drops the tag, never the file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct OwnedFiles {
    #[serde(default)]
    pub files: Vec<OwnedFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OwnedFile {
    pub path: String,
    #[serde(default)]
    pub bytes: u64,
}

fn owned_files_path(root: &std::path::Path, id: &NetworkId) -> PathBuf {
    membership_dir_in(root, id).join("files.json")
}

pub(crate) fn owned_files_in(root: &std::path::Path, id: &NetworkId) -> OwnedFiles {
    std::fs::read_to_string(owned_files_path(root, id))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_owned_files_in(root: &std::path::Path, id: &NetworkId, files: &OwnedFiles) -> std::io::Result<()> {
    let path = owned_files_path(root, id);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, serde_json::to_vec_pretty(files).unwrap_or_default())
}

/// Tags a file with the network that brought it.
pub(crate) fn tag_file_in(root: &std::path::Path, id: &NetworkId, path: &str, bytes: u64) -> std::io::Result<()> {
    let mut files = owned_files_in(root, id);
    files.files.retain(|file| file.path != path);
    files.files.push(OwnedFile { path: path.to_string(), bytes });
    save_owned_files_in(root, id, &files)
}

/// Drops a file's tag (deleted, or the membership left).
pub(crate) fn untag_file_in(root: &std::path::Path, id: &NetworkId, path: &str) -> std::io::Result<()> {
    let mut files = owned_files_in(root, id);
    let before = files.files.len();
    files.files.retain(|file| file.path != path);
    if files.files.len() == before {
        return Ok(());
    }
    save_owned_files_in(root, id, &files)
}

/// Bytes a membership's files take now: only files still on disk count.
pub(crate) fn owned_bytes_in(root: &std::path::Path, id: &NetworkId) -> u64 {
    owned_files_in(root, id)
        .files
        .iter()
        .filter(|file| std::path::Path::new(&file.path).exists())
        .map(|file| file.bytes)
        .sum()
}

/// The membership a file belongs to, among `ids`.
pub(crate) fn owner_of_in(root: &std::path::Path, ids: &[NetworkId], path: &str) -> Option<NetworkId> {
    ids.iter()
        .find(|id| owned_files_in(root, id).files.iter().any(|file| file.path == path))
        .cloned()
}

/// Why a membership's download does not fit its disk quota.
pub fn disk_quota_refusal(quotas: &MembershipQuotas, used: u64, incoming: u64) -> Option<String> {
    let limit = quotas.disk_bytes?;
    (used.saturating_add(incoming) > limit).then(|| {
        format!(
            "membership_quota_exceeded: this network's files would take {:.1} GiB and its disk quota on this machine is {:.1} GiB",
            used.saturating_add(incoming) as f64 / 1_073_741_824.0,
            limit as f64 / 1_073_741_824.0
        )
    })
}

/// Why a membership's deploy does not fit its quota (plan task 5.1).
pub fn vram_quota_refusal(quotas: &MembershipQuotas, slice_bytes: u64) -> Option<String> {
    let limit = quotas.vram_bytes?;
    (slice_bytes > limit).then(|| {
        format!(
            "membership_quota_exceeded: the slice needs {:.1} GiB of weights and this network's VRAM quota on this machine is {:.1} GiB",
            slice_bytes as f64 / 1_073_741_824.0,
            limit as f64 / 1_073_741_824.0
        )
    })
}

/// Whether an own-network slice of `needed` bytes is kept out by remote
/// slices: it does not fit the free VRAM plus what the own slice it replaces
/// releases (plan task 5.2).
pub fn blocked_by_remote(needed: u64, free: u64, own_loaded: u64) -> bool {
    needed > free.saturating_add(own_loaded)
}

/// One network this node joined besides its own.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RemoteMembership {
    pub network_id: NetworkId,
    pub display_name: String,
    pub role: RemoteRole,
    /// That network's connection key: the credential its members share.
    pub connection_key: String,
    /// The network part of the config that network handed over at admission
    /// (name, policies, relays). The node applies it to that context only.
    #[serde(default)]
    pub network: crate::config::NetworkSettings,
    #[serde(default)]
    pub bootstrap_nodes: Vec<String>,
    #[serde(default)]
    pub relay_peers: Vec<String>,
    /// Management delegated to that network's admins (decision 5).
    #[serde(default)]
    pub delegated: bool,
    #[serde(default)]
    pub quotas: MembershipQuotas,
    #[serde(default)]
    pub joined_at: i64,
    /// The port this machine's inference server for that network listens on
    /// and announces there (plan task 5.0). Allocated at join; `None` on a
    /// membership saved before, which gets one at start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inference_port: Option<u16>,
}

/// The networks this node joined besides its own.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Memberships {
    #[serde(default)]
    pub remote: Vec<RemoteMembership>,
}

/// Why a join is refused before any request leaves the node.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JoinRefusal {
    /// The target is this node's own network.
    OwnNetwork,
    /// The node is already a member there, with this role. Changing role is
    /// leave and join again.
    AlreadyMember { role: RemoteRole },
}

impl JoinRefusal {
    pub fn code(&self) -> &'static str {
        match self {
            Self::OwnNetwork => "own_network",
            Self::AlreadyMember { .. } => "already_member",
        }
    }
}

impl std::fmt::Display for JoinRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::OwnNetwork => f.write_str("this is the node's own network"),
            Self::AlreadyMember { role } => write!(
                f,
                "the node is already a {} of this network; leave it before joining with another role",
                match role {
                    RemoteRole::Visitor => "visitor",
                    RemoteRole::Worker => "worker",
                }
            ),
        }
    }
}

impl Memberships {
    pub fn is_empty(&self) -> bool {
        self.remote.is_empty()
    }

    pub fn get(&self, id: &NetworkId) -> Option<&RemoteMembership> {
        self.remote.iter().find(|m| &m.network_id == id)
    }

    pub fn get_mut(&mut self, id: &NetworkId) -> Option<&mut RemoteMembership> {
        self.remote.iter_mut().find(|m| &m.network_id == id)
    }

    /// The rules of spec section 3, checked before a join request is sent.
    pub fn check_join(&self, own: &NetworkId, target: &NetworkId) -> Result<(), JoinRefusal> {
        if own == target {
            return Err(JoinRefusal::OwnNetwork);
        }
        if let Some(existing) = self.get(target) {
            return Err(JoinRefusal::AlreadyMember { role: existing.role });
        }
        Ok(())
    }

    /// Adds a membership the remote network approved. Refused by the same
    /// rules as [`Self::check_join`], so an approval that raced a second join
    /// cannot create a duplicate.
    pub fn insert(&mut self, own: &NetworkId, membership: RemoteMembership) -> Result<(), JoinRefusal> {
        self.check_join(own, &membership.network_id)?;
        self.remote.push(membership);
        Ok(())
    }

    /// A port for a new membership's inference server: the first above the
    /// own one that no membership holds.
    pub fn next_inference_port(&self, own_port: u16) -> u16 {
        let mut port = own_port.saturating_add(1);
        while self.remote.iter().any(|m| m.inference_port == Some(port)) {
            port = port.saturating_add(1);
        }
        port
    }

    /// Gives every membership without a port one (memberships saved before
    /// 5.0). Returns whether any changed.
    pub fn assign_inference_ports(&mut self, own_port: u16) -> bool {
        let mut changed = false;
        for index in 0..self.remote.len() {
            if self.remote[index].inference_port.is_none() {
                let port = self.next_inference_port(own_port);
                self.remote[index].inference_port = Some(port);
                changed = true;
            }
        }
        changed
    }

    /// Removes a membership; returns it when there was one.
    pub fn remove(&mut self, id: &NetworkId) -> Option<RemoteMembership> {
        let index = self.remote.iter().position(|m| &m.network_id == id)?;
        Some(self.remote.remove(index))
    }

    /// Memberships whose management is delegated to their admins.
    pub fn delegated_count(&self) -> usize {
        self.remote.iter().filter(|m| m.delegated).count()
    }

    /// Decision 5: with two or more delegated memberships, remote admins may
    /// only start model downloads on this machine.
    pub fn delegation_limited(&self) -> bool {
        self.delegated_count() >= 2
    }

    /// The membership a model reference names by network, matching the
    /// display name first (case-insensitive) and the id or its short form
    /// otherwise. `Err(names)` lists the candidates when a name is ambiguous.
    pub fn find_by_label(&self, label: &str) -> Result<Option<&RemoteMembership>, Vec<String>> {
        let by_name: Vec<&RemoteMembership> = self
            .remote
            .iter()
            .filter(|m| m.display_name.eq_ignore_ascii_case(label))
            .collect();
        match by_name.len() {
            1 => return Ok(Some(by_name[0])),
            0 => {}
            _ => {
                return Err(by_name
                    .iter()
                    .map(|m| format!("{} ({})", m.display_name, m.network_id.short()))
                    .collect())
            }
        }
        Ok(self
            .remote
            .iter()
            .find(|m| m.network_id.as_str() == label || m.network_id.short() == label))
    }

    /// The label the interface and `/v1/models` show for a membership: its
    /// name, with the short id appended when another network shares it.
    pub fn label(&self, own_name: &str, id: &NetworkId) -> Option<String> {
        let membership = self.get(id)?;
        let collides = membership.display_name.eq_ignore_ascii_case(own_name)
            || self
                .remote
                .iter()
                .filter(|m| m.display_name.eq_ignore_ascii_case(&membership.display_name))
                .count()
                > 1;
        Some(if collides {
            format!("{} ({})", membership.display_name, id.short())
        } else {
            membership.display_name.clone()
        })
    }
}

/// Where a remote membership keeps its files.
pub fn membership_dir(id: &NetworkId) -> PathBuf {
    membership_dir_in(&crate::config::project_root(), id)
}

pub(crate) fn membership_dir_in(root: &std::path::Path, id: &NetworkId) -> PathBuf {
    let safe: String = id
        .0
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    root.join("networks").join(safe)
}

/// A remote membership's cached trust chain.
pub fn membership_trust_path(id: &NetworkId) -> PathBuf {
    membership_dir(id).join("trust.json")
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_belongs_to_the_network_that_brought_it_and_counts_against_its_quota() {
        let root = std::env::temp_dir().join(format!("pom-owned-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&root).unwrap();
        let b = NetworkId::new("bbbb-owned");
        let c = NetworkId::new("cccc-owned");
        let file = root.join("model.gguf");
        std::fs::write(&file, b"x").unwrap();
        let path = file.to_string_lossy().to_string();
        tag_file_in(&root, &b, &path, 5 << 30).unwrap();
        assert_eq!(owner_of_in(&root, &[b.clone(), c.clone()], &path), Some(b.clone()));
        assert_eq!(owned_bytes_in(&root, &b), 5 << 30);
        assert_eq!(owned_bytes_in(&root, &c), 0);
        let quotas = MembershipQuotas { vram_bytes: None, disk_bytes: Some(8 << 30) };
        assert!(disk_quota_refusal(&quotas, owned_bytes_in(&root, &b), 2 << 30).is_none());
        assert!(disk_quota_refusal(&quotas, owned_bytes_in(&root, &b), 4 << 30).is_some());
        // A file gone from disk no longer counts.
        std::fs::remove_file(&file).unwrap();
        assert_eq!(owned_bytes_in(&root, &b), 0);
        untag_file_in(&root, &b, &path).unwrap();
        assert_eq!(owner_of_in(&root, &[b], &path), None);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn an_own_slice_is_blocked_only_when_remote_slices_leave_too_little() {
        let gib = 1u64 << 30;
        // 6 GiB free, the own slice it replaces frees 4: an 8 GiB slice fits.
        assert!(!blocked_by_remote(8 * gib, 6 * gib, 4 * gib));
        assert!(blocked_by_remote(11 * gib, 6 * gib, 4 * gib));
    }

    #[test]
    fn a_slice_over_the_vram_quota_is_refused() {
        let gib = 1u64 << 30;
        let quotas = MembershipQuotas { vram_bytes: Some(8 * gib), disk_bytes: None };
        assert!(vram_quota_refusal(&quotas, 8 * gib).is_none());
        let refusal = vram_quota_refusal(&quotas, 9 * gib).unwrap();
        assert!(refusal.starts_with("membership_quota_exceeded"));
        assert!(vram_quota_refusal(&MembershipQuotas::default(), 100 * gib).is_none());
    }

    #[test]
    fn each_membership_gets_its_own_inference_port() {
        let mut memberships = Memberships::default();
        for (index, id) in ["a", "b", "c"].iter().enumerate() {
            memberships.remote.push(RemoteMembership {
                network_id: NetworkId::new(*id),
                display_name: id.to_string(),
                role: RemoteRole::Worker,
                connection_key: String::new(),
                network: Default::default(),
                bootstrap_nodes: vec![],
                relay_peers: vec![],
                delegated: false,
                quotas: Default::default(),
                joined_at: 0,
                inference_port: (index == 1).then_some(8182),
            });
        }
        assert!(memberships.assign_inference_ports(8181));
        let ports: Vec<_> = memberships.remote.iter().map(|m| m.inference_port.unwrap()).collect();
        assert_eq!(ports, vec![8183, 8182, 8184]);
        assert!(!memberships.assign_inference_ports(8181));
        assert_eq!(memberships.next_inference_port(8181), 8185);
    }

    use super::*;

    fn membership(id: &str, name: &str, role: RemoteRole) -> RemoteMembership {
        RemoteMembership {
            network_id: NetworkId::new(id),
            display_name: name.into(),
            role,
            connection_key: "k".into(),
            network: Default::default(),
            bootstrap_nodes: vec![],
            relay_peers: vec![],
            delegated: false,
            quotas: Default::default(),
            joined_at: 0,
            inference_port: None,
        }
    }

    #[test]
    fn an_old_config_without_memberships_reads_as_none() {
        let parsed: Memberships = serde_json::from_str("{}").unwrap();
        assert!(parsed.is_empty());
    }

    #[test]
    fn memberships_round_trip() {
        let mut m = Memberships::default();
        m.remote.push(membership("abcdef", "Lab", RemoteRole::Worker));
        let text = serde_json::to_string(&m).unwrap();
        assert!(text.contains("\"role\":\"worker\""));
        let back: Memberships = serde_json::from_str(&text).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn the_own_network_cannot_be_joined() {
        let m = Memberships::default();
        let own = NetworkId::new("own");
        assert_eq!(m.check_join(&own, &own), Err(JoinRefusal::OwnNetwork));
    }

    #[test]
    fn one_membership_per_network_whatever_the_role() {
        let own = NetworkId::new("own");
        let mut m = Memberships::default();
        m.insert(&own, membership("b", "B", RemoteRole::Visitor)).unwrap();
        let again = membership("b", "B", RemoteRole::Worker);
        assert_eq!(
            m.insert(&own, again),
            Err(JoinRefusal::AlreadyMember { role: RemoteRole::Visitor })
        );
        assert_eq!(m.remote.len(), 1);
        assert!(m.remove(&NetworkId::new("b")).is_some());
        assert!(m.check_join(&own, &NetworkId::new("b")).is_ok());
    }

    #[test]
    fn delegation_is_limited_from_two_delegated_memberships() {
        let mut m = Memberships::default();
        let mut a = membership("a", "A", RemoteRole::Worker);
        a.delegated = true;
        m.remote.push(a.clone());
        assert!(!m.delegation_limited());
        a.network_id = NetworkId::new("b");
        m.remote.push(a);
        assert!(m.delegation_limited());
    }

    #[test]
    fn labels_disambiguate_colliding_names() {
        let mut m = Memberships::default();
        m.remote.push(membership("aaaa1111", "Lab", RemoteRole::Visitor));
        m.remote.push(membership("bbbb2222", "lab", RemoteRole::Visitor));
        m.remote.push(membership("cccc3333", "Home", RemoteRole::Visitor));
        m.remote.push(membership("dddd4444", "Solo", RemoteRole::Visitor));
        assert_eq!(m.label("Mine", &NetworkId::new("aaaa1111")).unwrap(), "Lab (aaaa)");
        assert_eq!(m.label("home", &NetworkId::new("cccc3333")).unwrap(), "Home (cccc)");
        assert_eq!(m.label("Mine", &NetworkId::new("dddd4444")).unwrap(), "Solo");
        assert!(m.find_by_label("Lab").is_err());
        assert_eq!(m.find_by_label("bbbb").unwrap().unwrap().display_name, "lab");
        assert_eq!(m.find_by_label("solo").unwrap().unwrap().display_name, "Solo");
        assert!(m.find_by_label("nowhere").unwrap().is_none());
    }

    #[test]
    fn the_membership_dir_never_escapes_the_root() {
        let dir = membership_dir_in(std::path::Path::new("/r"), &NetworkId::new("../x/y"));
        assert_eq!(dir, std::path::Path::new("/r/networks/___x_y"));
    }
}
