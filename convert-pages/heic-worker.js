// Opens iPhone photos (HEIC), away from the page so it keeps responding.
importScripts("vendor/libheif-bundle.js");
onmessage = async ({ data }) => {
  try {
    const heif = await libheif(), pictures = new heif.HeifDecoder().decode(data);
    if (!pictures.length) throw new Error("No picture inside");
    // Bursts and live photos hold several. The main one is what a phone shows.
    const picture = pictures.find(each => each.is_primary?.()) || pictures[0], width = picture.get_width(), height = picture.get_height();
    const shown = await new Promise((resolve, reject) => picture.display({ data: new Uint8ClampedArray(width * height * 4).fill(255), width, height }, made => made ? resolve(made) : reject(new Error("Not readable"))));
    postMessage({ width, height, pixels: shown.data }, [shown.data.buffer]);
  } catch (error) { postMessage({ error: String(error?.message || error) }); }
};
