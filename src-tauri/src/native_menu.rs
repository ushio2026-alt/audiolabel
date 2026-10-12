//! Owns one native menu tree. No JS menu resources or per-item IPC channels.
use audiolabel_core::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};
use tauri::{
    menu::{
        AboutMetadata, CheckMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu,
    },
    AppHandle,
};

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub text: String,
    pub enabled: bool,
    pub accelerator: Option<String>,
    pub checked: Option<bool>,
    pub predefined: Option<Predefined>,
    pub items: Option<Vec<Node>>,
}
#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Predefined {
    About,
    Separator,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Cut,
    Copy,
    Paste,
    SelectAll,
}
#[derive(Clone, Serialize)]
pub struct Action {
    pub owner: String,
    pub revision: u64,
    pub id: String,
}
struct Installed {
    owner: String,
    revision: u64,
    menu: Menu<tauri::Wry>,
    nodes: Vec<Node>,
    items: HashMap<String, MenuItemKind<tauri::Wry>>,
}
#[derive(Default)]
pub struct NativeMenus {
    current: Mutex<Option<Installed>>,
}
fn error(value: impl std::fmt::Display) -> AppError {
    AppError::new("NativeMenu", value.to_string())
}
fn visit<'a>(nodes: &'a [Node], f: &mut impl FnMut(&'a Node) -> Result<()>) -> Result<()> {
    for node in nodes {
        f(node)?;
        if let Some(children) = &node.items {
            visit(children, f)?;
        }
    }
    Ok(())
}
fn validate(owner: &str, nodes: &[Node]) -> Result<()> {
    if owner.is_empty() || owner.len() > 64 || nodes.iter().any(|n| n.items.is_none()) {
        return Err(error("原生菜单输入无效"));
    }
    fn scan(nodes: &[Node], depth: usize, ids: &mut HashSet<String>) -> Result<()> {
        if depth > 8 {
            return Err(error("原生菜单层级过深"));
        }
        for n in nodes {
            if n.id.is_empty()
                || n.id.len() > 128
                || n.text.len() > 16384
                || n.accelerator.as_ref().is_some_and(|v| v.len() > 128)
                || !ids.insert(n.id.clone())
                || ids.len() > 2048
                || (n.items.is_some()
                    && (n.predefined.is_some() || n.checked.is_some() || n.accelerator.is_some()))
                || (n.predefined.is_some() && (n.checked.is_some() || n.accelerator.is_some()))
            {
                return Err(error("原生菜单字段无效或超出上限"));
            }
            if let Some(children) = &n.items {
                scan(children, depth + 1, ids)?;
            }
        }
        Ok(())
    }
    scan(nodes, 0, &mut HashSet::new())
}
fn same_tree(a: &[Node], b: &[Node]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(a, b)| {
            a.id == b.id
                && a.text == b.text
                && a.predefined == b.predefined
                && a.checked.is_some() == b.checked.is_some()
                && match (&a.items, &b.items) {
                    (Some(a), Some(b)) => same_tree(a, b),
                    (None, None) => true,
                    _ => false,
                }
        })
}
fn build(
    app: &AppHandle,
    nodes: &[Node],
    prefix: &str,
    items: &mut HashMap<String, MenuItemKind<tauri::Wry>>,
) -> tauri::Result<Vec<MenuItemKind<tauri::Wry>>> {
    nodes
        .iter()
        .map(|n| {
            let id = format!("{prefix}:{}", n.id);
            let item = if let Some(children) = &n.items {
                let submenu = Submenu::with_id(app, &id, &n.text, n.enabled)?;
                for item in build(app, children, prefix, items)? {
                    submenu.append(&item)?;
                }
                MenuItemKind::Submenu(submenu)
            } else if let Some(kind) = &n.predefined {
                let text = Some(n.text.as_str());
                MenuItemKind::Predefined(match kind {
                    Predefined::About => PredefinedMenuItem::about(
                        app,
                        text,
                        Some(AboutMetadata {
                            name: Some("AudioLabel".into()),
                            version: Some(env!("CARGO_PKG_VERSION").into()),
                            ..Default::default()
                        }),
                    )?,
                    Predefined::Separator => PredefinedMenuItem::separator(app)?,
                    Predefined::Services => PredefinedMenuItem::services(app, text)?,
                    Predefined::Hide => PredefinedMenuItem::hide(app, text)?,
                    Predefined::HideOthers => PredefinedMenuItem::hide_others(app, text)?,
                    Predefined::ShowAll => PredefinedMenuItem::show_all(app, text)?,
                    Predefined::Cut => PredefinedMenuItem::cut(app, text)?,
                    Predefined::Copy => PredefinedMenuItem::copy(app, text)?,
                    Predefined::Paste => PredefinedMenuItem::paste(app, text)?,
                    Predefined::SelectAll => PredefinedMenuItem::select_all(app, text)?,
                })
            } else if let Some(checked) = n.checked {
                MenuItemKind::Check(CheckMenuItem::with_id(
                    app,
                    &id,
                    &n.text,
                    n.enabled,
                    checked,
                    n.accelerator.as_deref(),
                )?)
            } else {
                MenuItemKind::MenuItem(MenuItem::with_id(
                    app,
                    &id,
                    &n.text,
                    n.enabled,
                    n.accelerator.as_deref(),
                )?)
            };
            items.insert(n.id.clone(), item.clone());
            Ok(item)
        })
        .collect()
}
fn apply(
    items: &HashMap<String, MenuItemKind<tauri::Wry>>,
    before: &[Node],
    after: &[Node],
) -> tauri::Result<()> {
    let mut old = HashMap::new();
    let _ = visit(before, &mut |n| {
        old.insert(n.id.as_str(), n);
        Ok(())
    });
    let mut result = Ok(());
    let _ = visit(after, &mut |n| {
        if result.is_err() {
            return Ok(());
        }
        let Some(prev) = old.get(n.id.as_str()) else {
            return Ok(());
        };
        if n == *prev {
            return Ok(());
        }
        result = (|| {
            match &items[&n.id] {
                MenuItemKind::MenuItem(item) => {
                    if n.enabled != prev.enabled {
                        item.set_enabled(n.enabled)?;
                    }
                    if n.accelerator != prev.accelerator {
                        item.set_accelerator(n.accelerator.as_deref())?;
                    }
                }
                MenuItemKind::Check(item) => {
                    if n.enabled != prev.enabled {
                        item.set_enabled(n.enabled)?;
                    }
                    if n.checked != prev.checked {
                        item.set_checked(n.checked.unwrap())?;
                    }
                    if n.accelerator != prev.accelerator {
                        item.set_accelerator(n.accelerator.as_deref())?;
                    }
                }
                MenuItemKind::Submenu(item) if n.enabled != prev.enabled => {
                    item.set_enabled(n.enabled)?;
                }
                _ => {}
            }
            Ok(())
        })();
        Ok(())
    });
    result
}
impl NativeMenus {
    pub fn update(
        &self,
        app: &AppHandle,
        owner: String,
        revision: u64,
        nodes: Vec<Node>,
    ) -> Result<()> {
        validate(&owner, &nodes)?;
        let mut current = self.current.lock().map_err(error)?;
        if let Some(previous) = current.as_mut() {
            if previous.owner == owner && revision <= previous.revision {
                return Err(error("原生菜单请求已过期"));
            }
            if previous.owner == owner && same_tree(&previous.nodes, &nodes) {
                if let Err(failure) = apply(&previous.items, &previous.nodes, &nodes) {
                    // Restore every possibly changed property before publishing a failure.
                    if let Err(rollback) = apply(&previous.items, &nodes, &previous.nodes) {
                        return Err(error(format!("{failure}; 原生菜单恢复失败: {rollback}")));
                    }
                    return Err(error(failure));
                }
                previous.nodes = nodes;
                previous.revision = revision;
                return Ok(());
            }
        }
        let menu = Menu::new(app).map_err(error)?;
        let mut items = HashMap::new();
        let prefix = format!("audiolabel:{owner}:{revision}");
        for item in build(app, &nodes, &prefix, &mut items).map_err(error)? {
            menu.append(&item).map_err(error)?;
        }
        if let Err(failure) = app.set_menu(menu.clone()) {
            if let Some(previous) = current.as_ref() {
                app.set_menu(previous.menu.clone()).map_err(error)?;
            }
            return Err(error(failure));
        }
        *current = Some(Installed {
            owner,
            revision,
            menu,
            nodes,
            items,
        });
        Ok(())
    }
    pub fn clear(&self, app: &AppHandle, owner: &str) -> Result<()> {
        let mut current = self.current.lock().map_err(error)?;
        if current
            .as_ref()
            .is_some_and(|installed| installed.owner == owner)
        {
            app.remove_menu().map_err(error)?;
            current.take();
        }
        Ok(())
    }
    pub fn action(&self, native_id: &str) -> Option<Action> {
        // The main thread must never wait for a setter that is waiting on it.
        let current = self.current.try_lock().ok()?;
        let current = current.as_ref()?;
        let (id, _) = current
            .items
            .iter()
            .find(|(_, item)| item.id().as_ref() == native_id)?;
        let mut enabled = false;
        let _ = visit(&current.nodes, &mut |node| {
            if &node.id == id {
                enabled = node.enabled;
            }
            Ok(())
        });
        enabled.then(|| Action {
            owner: current.owner.clone(),
            revision: current.revision,
            id: id.clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn nodes() -> Vec<Node> {
        serde_json::from_value(serde_json::json!([{ "id":"root","text":"Test","enabled":true,"items":[{"id":"item","text":"Action","enabled":true,"checked":false}]}])).unwrap()
    }
    #[test]
    fn state_changes_reuse_tree_but_shape_changes_replace_it() {
        let base = nodes();
        let mut next = base.clone();
        next[0].items.as_mut().unwrap()[0].enabled = false;
        next[0].items.as_mut().unwrap()[0].checked = Some(true);
        next[0].items.as_mut().unwrap()[0].accelerator = Some("Cmd+KeyA".into());
        assert!(same_tree(&base, &next));
        next[0].items.as_mut().unwrap()[0].checked = None;
        assert!(!same_tree(&base, &next));
        next = base.clone();
        next[0].items.as_mut().unwrap().pop();
        assert!(!same_tree(&base, &next));
    }
    #[test]
    fn malformed_tree_is_rejected_before_allocating_native_resources() {
        let base = nodes();
        assert!(validate("owner", &base).is_ok());
        let mut duplicate = base.clone();
        duplicate[0].items.as_mut().unwrap()[0].id = "root".into();
        assert!(validate("owner", &duplicate).is_err());
        let mut invalid = base.clone();
        invalid[0].checked = Some(false);
        assert!(validate("owner", &invalid).is_err());
        assert!(validate("", &base).is_err());
        assert!(validate("owner", base[0].items.as_ref().unwrap()).is_err());
    }
}
