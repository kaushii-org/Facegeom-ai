
function renderPaletteSwatches(colors) {
  const container = $("paletteSwatches");

  if (!container) return;

  container.replaceChildren();

  if (!Array.isArray(colors) || !colors.length) return;

  colors.forEach(color => {
    const item = document.createElement("div");
    item.className = "palette-swatch";

    const colourBox = document.createElement("span");
    colourBox.className = "palette-swatch-colour";
    colourBox.style.backgroundColor = color.hex;
    colourBox.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.textContent = color.name;

    item.title = color.name;
    item.setAttribute("aria-label", color.name);

    item.append(colourBox, name);
    container.appendChild(item);
  });
}
