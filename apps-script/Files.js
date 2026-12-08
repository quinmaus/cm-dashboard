function filesGrant_(claims) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Files is unavailable.");
  checklistSession_(claims, "files-grant");
  const secret = PropertiesService.getScriptProperties().getProperty("files.gateway.signing-key");
  if (!/^[a-f0-9]{64}$/i.test(secret || "")) throw new Error("Files hasn’t been configured yet.");
  const sub = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, claims.email.toLowerCase())
    .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
  const exp = Date.now() + 120000;
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ sub, aud: "cm-files", exp })).replace(/=+$/, "");
  const signature = Utilities.computeHmacSha256Signature(payload, secret);
  return { grant: payload + "." + Utilities.base64EncodeWebSafe(signature).replace(/=+$/, ""), exp };
}
