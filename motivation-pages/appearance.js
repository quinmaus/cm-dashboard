"use strict";

(() => {
  if (!window.cmSession) return;
  const load = cmSession.load;
  let initialized = false;
  cmSession.load = async (...args) => {
    const session = await load(...args);
    if (session && !initialized) {
      initialized = true;
      setupAppearance();
    }
    return session;
  };

  async function setupAppearance() {
    const bar = document.createElement("div");
    bar.className = "cm-appearance";
    const label = document.createElement("label");
    label.textContent = "Appearance ";
    const select = document.createElement("select");
    select.append(new Option("Light", "light"), new Option("Dark", "dark"));
    const feedback = document.createElement("span");
    feedback.setAttribute("role", "status");
    label.append(select);
    bar.append(label, feedback);
    const main = document.querySelector("main");
    if (!main) return;
    const heading = main.querySelector("h1");
    if (heading) heading.after(bar);
    else main.prepend(bar);
    let theme = "light";
    const apply = result => {
      theme = result.theme;
      document.documentElement.dataset.theme = theme;
      select.value = theme;
      const motivation = document.getElementById("motivation-card");
      if (motivation) motivation.hidden = !result.motivationAvailable;
      const navigation = document.querySelector(".site-links");
      const emailLink = navigation?.querySelector("[data-email-link]");
      if (!result.emailAvailable) emailLink?.remove();
      else if (navigation && !emailLink) {
        const link = document.createElement("a");
        link.href = "https://email.charlesmaus.com/";
        link.textContent = "Email";
        link.dataset.emailLink = "";
        if (location.hostname === "email.charlesmaus.com") link.setAttribute("aria-current", "page");
        navigation.append(link);
      }
    };
    async function sync() {
      if (select.disabled) return;
      select.disabled = true;
      try {
        apply(await cmSession.request("theme-get"));
        feedback.textContent = "";
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    }
    select.addEventListener("change", async () => {
      select.disabled = true;
      try {
        apply(await cmSession.request("theme-save", { theme: select.value }));
        feedback.textContent = "";
      } catch (error) {
        select.value = theme;
        feedback.textContent = error.message;
      } finally {
        select.disabled = false;
      }
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
    await sync();
  }
})();
