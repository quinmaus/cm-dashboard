// How an album can look to guests and on the big screen. Keep the names the same as THEMES in albums/model.js,
// and in App manager's list in appearance.js.
const plain = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const serif = 'Georgia, "Times New Roman", serif';
const round = 'ui-rounded, "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif';
export const themes = {
  paper: { title: "Paper", font: serif, colors: { back: "#f5f1e8", top: "#e9e0cd", ink: "#2b2620", card: "#fffdf8", button: "#7a4a24", text: "#ffffff" } },
  night: { title: "Night", font: plain, colors: { back: "#12141d", top: "#2a2350", ink: "#f4f2ff", card: "#1f2230", button: "#c4b2ff", text: "#1a1433" } },
  confetti: { title: "Confetti", font: round, colors: { back: "#fff8ec", top: "#ffd9e4", ink: "#3a1d33", card: "#ffffff", button: "#c2255c", text: "#ffffff" } },
  garden: { title: "Garden", font: serif, colors: { back: "#f1f6ec", top: "#cfe3c4", ink: "#20331f", card: "#ffffff", button: "#2f6b3a", text: "#ffffff" } },
  ocean: { title: "Ocean", font: plain, colors: { back: "#eaf5f9", top: "#b5dcec", ink: "#0f2e3d", card: "#ffffff", button: "#0b6685", text: "#ffffff" } },
  sunset: { title: "Sunset", font: round, colors: { back: "#2b1230", top: "#a5385a", ink: "#fff1e6", card: "#43203f", button: "#ffb45e", text: "#2b1230" } }
};
export function dress(node, theme) {
  const { colors, font } = themes[theme] || themes.paper;
  for (const [name, value] of Object.entries(colors)) node.style.setProperty("--album-" + name, value);
  node.style.setProperty("--album-font", font);
}
