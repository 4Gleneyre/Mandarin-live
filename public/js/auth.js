// Username and password sign-in.
const $ = (id) => document.getElementById(id);

export async function initAuth({ onSignedIn }) {
  let mode = "login";
  let needsCode = false;
  const form = $("auth-form");
  const setMode = (next) => {
    mode = next;
    $("auth-submit").textContent = mode === "login" ? "Sign in" : "Create account";
    $("auth-toggle").textContent = mode === "login" ? "New here? Create an account" : "Have an account? Sign in";
    $("auth-sub").textContent =
      mode === "login" ? "Sign in to keep your transcripts on every device." : "Pick a username and a password (8+ characters).";
    form.password.autocomplete = mode === "login" ? "current-password" : "new-password";
    $("code-row").hidden = !(mode === "signup" && needsCode);
    $("auth-error").textContent = "";
  };
  $("auth-toggle").onclick = () => setMode(mode === "login" ? "signup" : "login");
  form.onsubmit = async (event) => {
    event.preventDefault();
    $("auth-submit").disabled = true;
    $("auth-error").textContent = "";
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: mode,
          username: form.username.value.trim(),
          password: form.password.value,
          code: form.code.value.trim(),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn't sign in.");
      form.password.value = "";
      onSignedIn(data.user, data.serverKeys);
    } catch (error) {
      $("auth-error").textContent = error.message;
    } finally {
      $("auth-submit").disabled = false;
    }
  };

  try {
    const response = await fetch("/api/auth");
    const data = await response.json();
    needsCode = data.signupNeedsCode;
    if (data.user) return onSignedIn(data.user, data.serverKeys);
  } catch {
    $("auth-error").textContent = "Can't reach the server. Check your connection.";
  }
  setMode("login");
  $("auth").hidden = false;
}

export async function signOut() {
  await fetch("/api/auth", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "logout" }),
  }).catch(() => {});
  location.reload();
}
