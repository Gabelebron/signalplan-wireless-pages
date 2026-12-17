// PDF.js only needs the dynamic-import callback from the original Vite entry.
// The studio import map routes it here so opening a PDF never boots the shared app.
export const t = (load) => load()
