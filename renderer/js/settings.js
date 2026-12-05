/* Embedded dashboard settings: Beacon connection, profile, and appearance. */

const MASK = "********"; // what /api/settings returns for a stored password

const $ = (id) => document.getElementById(id);
window.BeabotsIcons?.hydrate(document);
const beaconUsernameInput = $("beaconUsername");
const beaconPasswordInput = $("beaconPassword");
const beaconPill = $("beaconPill");
const beaconStatus = $("beaconStatus");
const serverWarning = $("serverWarning");
const validateBeaconBtn = $("validateBeaconBtn");
const saveStatus = $("saveStatus");
const profileForm = $("profileForm");
const displayNameInput = $("displayNameInput");
const profileStatus = $("profileStatus");
const profileSaveBtn = $("profileSaveBtn");
const avatarPreview = $("avatarPreview");
const planLabel = $("planLabel");
const upgradeAccountButton = $("upgradeAccountButton");
const avatarButtons = [...document.querySelectorAll(".avatar-choice")];
const themeButtons = [...document.querySelectorAll(".choice-btn[data-theme]")];
const serverButtons = [...document.querySelectorAll(".choice-btn[data-server]")];

let currentTheme = window.beabotsTheme?.getTheme() || "light";
let currentServer = "s4";
let selectedAvatar = "avatar-penguin";

// Last values known to be saved on the server — used to show what changed.
let savedBeacon = { username: "", server: "s4" };
let savedProfile = { name: "", avatar: "avatar-penguin" };
let beaconConnected = false;
let passwordDirty = false;
let beaconBusy = false;

function setStatus(el, text, kind = "") {
  el.textContent = text;
  el.className = `save-status${kind ? " " + kind : ""}`;
}

function selectChoice(buttons, attribute, value) {
  buttons.forEach((button) => {
    const selected = button.dataset[attribute] === value;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

/* ---------------- Appearance ---------------- */

themeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    currentTheme = button.dataset.theme;
    selectChoice(themeButtons, "theme", currentTheme);
    window.beabotsTheme?.setTheme(currentTheme);
  });
});

// Follow theme changes made elsewhere (titlebar toggle, other browser tab).
new MutationObserver(() => {
  const theme = window.beabotsTheme?.getTheme();
  if (theme && theme !== currentTheme) {
    currentTheme = theme;
    selectChoice(themeButtons, "theme", currentTheme);
  }
}).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/* ---------------- Beacon connection ---------------- */

function renderBeaconStatus({ connected, validatedAt }) {
  beaconConnected = connected;
  if (connected) {
    const when = validatedAt
      ? new Date(validatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      : "recently";
    beaconPill.dataset.state = "ok";
    beaconStatus.textContent = `Connected · validated ${when}`;
  } else {
    beaconPill.dataset.state = "warn";
    beaconStatus.textContent = "Not validated";
  }
  updateBeaconControls();
}

function updateBeaconControls() {
  const serverChanged = currentServer !== savedBeacon.server;
  const dirty = serverChanged
    || passwordDirty
    || beaconUsernameInput.value.trim() !== savedBeacon.username;
  serverWarning.hidden = !serverChanged;
  validateBeaconBtn.querySelector("[data-button-label]").textContent =
    dirty || !beaconConnected ? "Validate and save" : "Validate again";
  validateBeaconBtn.disabled = beaconBusy;
}

serverButtons.forEach((button) => {
  button.addEventListener("click", () => {
    currentServer = button.dataset.server;
    selectChoice(serverButtons, "server", currentServer);
    updateBeaconControls();
  });
});

beaconUsernameInput.addEventListener("input", updateBeaconControls);
beaconPasswordInput.addEventListener("input", () => {
  passwordDirty = true;
  updateBeaconControls();
});
beaconPasswordInput.addEventListener("focus", () => {
  if (beaconPasswordInput.value === MASK) beaconPasswordInput.select();
});

$("toggleBeaconPassword").addEventListener("click", (event) => {
  const showing = beaconPasswordInput.type === "text";
  beaconPasswordInput.type = showing ? "password" : "text";
  event.currentTarget.querySelector("[data-button-label]").textContent = showing ? "Show" : "Hide";
  window.BeabotsIcons.replace(event.currentTarget.querySelector(".button-icon"), showing ? "eye" : "eye-off", {
    size: 16,
    className: "button-icon",
  });
});

async function loadSettings() {
  try {
    const settings = await fetchJSON("/api/settings");
    beaconUsernameInput.value = settings.username || "";
    beaconPasswordInput.value = settings.password || "";
    currentServer = settings.server === "s2" ? "s2" : "s4";
    savedBeacon = { username: beaconUsernameInput.value.trim(), server: currentServer };
    passwordDirty = false;
    selectChoice(serverButtons, "server", currentServer);
    selectChoice(themeButtons, "theme", currentTheme);
    renderBeaconStatus({
      connected: Boolean(settings.beacon_connected),
      validatedAt: settings.beacon_validated_at,
    });
  } catch (error) {
    selectChoice(themeButtons, "theme", currentTheme);
    renderBeaconStatus({ connected: false });
    setStatus(saveStatus, "Couldn't load settings. Reload the page to try again.", "error");
  }
}

// One action: save the credentials, then ask Beacon to validate them.
// Saving first means the server's "validated" state is set last and stays accurate.
validateBeaconBtn.addEventListener("click", async () => {
  beaconBusy = true;
  updateBeaconControls();
  setStatus(saveStatus, "Saving…");
  const username = beaconUsernameInput.value.trim();
  const password = beaconPasswordInput.value;
  try {
    const saved = await fetchJSON("/api/settings", {
      method: "POST",
      body: JSON.stringify({ username, password, server: currentServer }),
    });
    if (saved?.error) throw new Error(saved.error);
    savedBeacon = { username, server: currentServer };

    setStatus(saveStatus, "Validating with Beacon…");
    const payload = { username, server: currentServer };
    if (password && password !== MASK) payload.password = password;
    const result = await fetchJSON("/api/beacon/validate", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (!result.valid) {
      renderBeaconStatus({ connected: false });
      setStatus(
        saveStatus,
        `Saved, but Beacon rejected these credentials: ${result.error || "check the username and password."}`,
        "error",
      );
      window.parent.postMessage({ type: "settings-beacon-updated" }, location.origin);
      return;
    }

    beaconPasswordInput.value = MASK;
    passwordDirty = false;
    renderBeaconStatus({ connected: true, validatedAt: result.beacon_validated_at });
    setStatus(saveStatus, "Beacon connection saved and validated.", "success");
    window.parent.postMessage({ type: "settings-beacon-updated" }, location.origin);
  } catch (error) {
    setStatus(saveStatus, error.message || "Couldn't save the Beacon connection.", "error");
  } finally {
    beaconBusy = false;
    updateBeaconControls();
  }
});

/* ---------------- Profile ---------------- */

function selectAvatar(value) {
  selectedAvatar = avatarButtons.some((b) => b.dataset.avatar === value) ? value : "avatar-penguin";
  avatarButtons.forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.avatar === selectedAvatar));
  });
  avatarPreview.src = `assets/avatar/${selectedAvatar}.svg`;
}

function updateProfileControls() {
  const dirty = displayNameInput.value !== savedProfile.name || selectedAvatar !== savedProfile.avatar;
  profileSaveBtn.disabled = !dirty;
}

avatarButtons.forEach((button) => button.addEventListener("click", () => {
  selectAvatar(button.dataset.avatar);
  updateProfileControls();
}));
displayNameInput.addEventListener("input", updateProfileControls);

function setUpgradePending() {
  upgradeAccountButton.querySelector("[data-button-label]").textContent = "Upgrade requested";
  window.BeabotsIcons.replace(upgradeAccountButton.querySelector(".button-icon"), "clock-3", {
    size: 16,
    className: "button-icon",
  });
  upgradeAccountButton.disabled = true;
}

async function loadProfile() {
  try {
    const result = await fetchJSON("/api/auth/me");
    if (!result.authenticated || !result.user) {
      throw new Error("Your session has expired. Sign in again to edit your profile.");
    }
    const user = result.user;
    displayNameInput.value = user.display_name || user.profile_name || "";
    selectAvatar(user.avatar || "avatar-penguin");
    savedProfile = { name: displayNameInput.value, avatar: selectedAvatar };
    if (user.is_admin) {
      planLabel.textContent = "Administrator";
      upgradeAccountButton.hidden = true;
    } else if (user.role === "subscriber") {
      planLabel.textContent = "Subscriber";
      upgradeAccountButton.hidden = true;
    } else {
      planLabel.textContent = "Standard";
      if (user.upgrade_request_status === "pending") {
        setUpgradePending();
        setStatus(profileStatus, "Upgrade request pending.", "success");
      }
    }
    updateProfileControls();
  } catch (error) {
    planLabel.textContent = "—";
    upgradeAccountButton.hidden = true;
    setStatus(profileStatus, error.message || "Couldn't load your profile.", "error");
  }
}

profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  profileSaveBtn.disabled = true;
  setStatus(profileStatus, "Saving…");
  try {
    const result = await fetchJSON("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify({ display_name: displayNameInput.value, avatar: selectedAvatar }),
    });
    if (!result.user) throw new Error(result.error || "Couldn't save your profile.");
    displayNameInput.value = result.user.display_name || "";
    selectAvatar(result.user.avatar || "avatar-penguin");
    savedProfile = { name: displayNameInput.value, avatar: selectedAvatar };
    setStatus(profileStatus, "Profile saved.", "success");
    window.parent.postMessage({ type: "settings-profile-updated", user: result.user }, location.origin);
  } catch (error) {
    setStatus(profileStatus, error.message || "Couldn't save your profile.", "error");
  } finally {
    updateProfileControls();
  }
});

upgradeAccountButton.addEventListener("click", async () => {
  upgradeAccountButton.disabled = true;
  setStatus(profileStatus, "Sending upgrade request…");
  try {
    const result = await fetchJSON("/api/auth/upgrade-request", {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (result.status !== "pending") throw new Error(result.error || "Could not send your request.");
    setUpgradePending();
    setStatus(profileStatus, "Upgrade request sent. An administrator will review it.", "success");
  } catch (error) {
    upgradeAccountButton.disabled = false;
    setStatus(profileStatus, error.message || "Could not send your request.", "error");
  }
});

loadSettings();
loadProfile();