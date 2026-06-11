// Rebindable controls. Persisted to localStorage, edited via the F5 menu.
(function () {
  const DEFAULTS = {
    forward:  { code: "KeyW",        label: "Move forward" },
    back:     { code: "KeyS",        label: "Move back" },
    left:     { code: "KeyA",        label: "Move left" },
    right:    { code: "KeyD",        label: "Move right" },
    jump:     { code: "Space",       label: "Jump / fly up" },
    sprint:   { code: "ShiftLeft",   label: "Sprint" },
    sneak:    { code: "ControlLeft", label: "Sneak / fly down" },
    fly:      { code: "KeyF",        label: "Toggle fly" },
    inventory:{ code: "KeyE",        label: "Inventory" },
    chat:     { code: "KeyT",        label: "Open chat" },
    debug:    { code: "F3",          label: "Debug overlay" },
    keymenu:  { code: "F5",          label: "Key bindings menu" },
    console:  { code: "F6",          label: "Admin console" },
  };

  let codes = {};

  function load() {
    codes = {};
    for (const [a, d] of Object.entries(DEFAULTS)) codes[a] = d.code;
    try {
      const saved = JSON.parse((localStorage.getItem("buildcraftbinds") || localStorage.getItem("mc2binds")) || "{}");
      for (const a of Object.keys(DEFAULTS))
        if (typeof saved[a] === "string") codes[a] = saved[a];
    } catch {}
  }

  function save() { localStorage.setItem("buildcraftbinds", JSON.stringify(codes)); }

  load();

  MC.binds = {
    actions: () => Object.keys(DEFAULTS),
    label: (a) => DEFAULTS[a].label,
    code: (a) => codes[a],
    set(action, code) { codes[action] = code; save(); },
    resetDefaults() {
      for (const [a, d] of Object.entries(DEFAULTS)) codes[a] = d.code;
      save();
    },
    // pretty-print a KeyboardEvent.code for the menu
    pretty(code) {
      return code
        .replace(/^Key/, "").replace(/^Digit/, "")
        .replace(/^Arrow/, "Arrow ")
        .replace("ControlLeft", "Left Ctrl").replace("ControlRight", "Right Ctrl")
        .replace("ShiftLeft", "Left Shift").replace("ShiftRight", "Right Shift")
        .replace("AltLeft", "Left Alt").replace("AltRight", "Right Alt");
    },
  };
})();
