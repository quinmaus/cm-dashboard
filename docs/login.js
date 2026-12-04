"use strict";

const deployment = window.CM_APPS_SCRIPT_URL;
if (typeof deployment === "string" &&
    /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(deployment)) {
  const link = document.getElementById("sign-in");
  link.href = deployment;
  link.hidden = false;
  document.getElementById("status").hidden = true;
}
