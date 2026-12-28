// The page owns activation and dismissal. Share keyboard navigation across
// menus, settings and sheets, including widgets inserted after a data fetch.
(() => {
  const all = (node, selector) => Array.from(node.querySelectorAll(selector));
  const radioGroup = '[role="radiogroup"]';
  const menuSelector = '[role="menu"]';
  const dialogSelector = '[role="dialog"]';
  const widgets = [radioGroup, menuSelector, dialogSelector].join(",");
  const visible = node => node.isConnected && !node.closest('[hidden],[inert],[aria-hidden="true"]')
    && !node.matches(":disabled") && node.getClientRects().length && window.getComputedStyle(node).visibility === "visible";
  const radios = group => all(group, '[role="radio"]:not(:disabled)');
  const items = menu => all(menu, '[role="menuitem"]').filter(visible);
  const stops = dialog => all(dialog, 'a[href],button,input,select,textarea,[tabindex],summary')
    .filter(node => node.tabIndex >= 0 && visible(node));
  const owners = new Map();
  const dialogs = [];
  let trigger;
  let serial = 0;

  function syncRadios(group) {
    const options = radios(group);
    const current = options.find(node => node.getAttribute("aria-checked") === "true") || options[0];
    for (const node of options) node.tabIndex = node === current ? 0 : -1;
  }

  function sync() {
    for (const [popup, owner] of owners) {
      if (visible(popup)) continue;
      owners.delete(popup);
      const index = dialogs.indexOf(popup);
      if (index >= 0) dialogs.splice(index, 1);
      if (owner?.getAttribute("aria-controls") === popup.id) owner.removeAttribute("aria-controls");
      if (owner && visible(owner) && (document.activeElement === document.body || popup.contains(document.activeElement))) {
        owner.focus({ preventScroll: true });
      }
    }
    for (const popup of all(document, widgets)) {
      if (popup.matches(radioGroup)) { syncRadios(popup); continue; }
      if (owners.has(popup) || !visible(popup)) continue;
      if (popup.matches(menuSelector)) {
        const owner = popup.parentElement.querySelector('[aria-haspopup="menu"][aria-expanded="true"]') ||
          trigger?.closest('[aria-haspopup="menu"]');
        owners.set(popup, owner);
        popup.id ||= 'se-popup-' + ++serial;
        owner?.setAttribute("aria-controls", popup.id);
        if (!popup.hasAttribute("aria-label") && !popup.hasAttribute("aria-labelledby")) {
          popup.setAttribute("aria-label", owner?.getAttribute("aria-label") || "操作");
        }
        const options = items(popup);
        for (const option of options) option.tabIndex = -1;
        options[0]?.focus();
      } else {
        owners.set(popup, trigger);
        dialogs.push(popup);
        popup.setAttribute("aria-modal", "true");
        if (!popup.contains(document.activeElement)) {
          popup.tabIndex = -1;
          (stops(popup)[0] || popup).focus({ preventScroll: true });
        }
      }
    }
  }

  document.addEventListener("click", event => {
    const control = event.target.closest('button,a[href],[tabindex],input');
    if (control && !control.closest(menuSelector)) trigger = control;
  }, true);

  document.addEventListener("keydown", event => {
    const { key, target } = event;
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    const menu = target.closest(menuSelector);
    const group = target.closest(radioGroup);
    if (menu && (key === "Escape" || key === "Tab")) {
      const owner = owners.get(menu);
      owner?.focus();
      if (key === "Tab" && owner?.getAttribute("aria-expanded") === "true") owner.click();
      return;
    }
    if (key === "Tab" && dialogs.length) {
      const dialog = dialogs.at(-1);
      const list = stops(dialog);
      if (!list.length || !list.includes(target) || target === (event.shiftKey ? list[0] : list.at(-1))) {
        event.preventDefault();
        (event.shiftKey ? list.at(-1) : list[0])?.focus();
      }
      return;
    }
    if (!group && !menu) {
      if (key === "ArrowDown" && target.matches('[aria-haspopup="menu"][aria-expanded="false"]')) {
        event.preventDefault();
        target.click();
      }
      return;
    }
    const options = menu ? items(menu) : radios(group).filter(visible);
    const index = options.indexOf(target);
    if (index < 0) return;
    let next;
    if (key === "Home") next = 0;
    else if (key === "End") next = options.length - 1;
    else if (key === "ArrowDown" || (group && key === "ArrowRight")) next = index + 1;
    else if (key === "ArrowUp" || (group && key === "ArrowLeft")) next = index - 1;
    else return;
    event.preventDefault();
    const option = options[(next + options.length) % options.length];
    option.focus();
    if (group && target !== option) option.click();
  }, true);

  // Ignore price ticks and text updates. Only reconcile structural changes.
  new MutationObserver(records => {
    for (const record of records) {
      if (record.attributeName === "aria-checked" || record.attributeName === "disabled") {
        const group = record.target.closest(radioGroup);
        if (group) syncRadios(group);
        continue;
      }
      const nodes = record.type === "attributes" ? [record.target] : [...record.addedNodes, ...record.removedNodes];
      if (nodes.some(node => node.nodeType === 1 && (node.matches(widgets) || node.querySelector(widgets)))) {
        sync();
        return;
      }
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true,
    attributeFilter: ["hidden", "aria-checked", "disabled", "aria-hidden"] });
  sync();
})();
