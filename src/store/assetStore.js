// ============================================================
// CJH VIDEO EDITOR - Asset store
// Keeps the lists of installed stickers and fonts, and talks to
// electron/ipc/assetHandlers.js (File 46):
//   asset:list, asset:import, asset:remove
//
// Fonts: every imported font is registered with the browser
// (FontFace), so text clips in the preview can use it by its
// family name. The Edit panel (File 50) reads fontFamilies.
//
// Every action returns { ok: true, ... } or
// { ok: false, message } and never throws.
//
// Call loadAssets() once when the app starts (App.jsx, File 49).
// ============================================================

import { create } from 'zustand';
import { getPlayableUrl } from '../utils/fileHelpers';

const NOT_AVAILABLE = {
  ok: false,
  message: 'Importing stickers and fonts only works inside the CJH VIDEO EDITOR app.'
};

// Fonts already registered with the browser (by asset key)
const registeredFonts = new Set();

async function registerFont(asset) {
  const family = asset.meta && asset.meta.family;
  if (!family || registeredFonts.has(asset.key)) return;

  try {
    const face = new FontFace(family, `url("${getPlayableUrl(asset.path)}")`);
    await face.load();
    document.fonts.add(face);
    registeredFonts.add(asset.key);
  } catch (error) {
    console.warn('Could not load font:', family, error);
  }
}

async function registerFonts(fonts) {
  await Promise.all(fonts.map(registerFont));
}

async function callList(type) {
  const result = await window.cjh.invoke('asset:list', { type });
  return result && result.ok ? result.items : [];
}

export const useAssetStore = create((set, get) => ({
  stickers: [],
  fonts: [],
  loaded: false,

  // Reads both lists from the database and registers the fonts
  loadAssets: async () => {
    if (!window.cjh) return;
    try {
      const [stickers, fonts] = await Promise.all([callList('sticker'), callList('font')]);
      await registerFonts(fonts);
      set({ stickers, fonts, loaded: true });
    } catch (error) {
      console.warn('Could not load assets:', error);
      set({ loaded: true });
    }
  },

  // type: 'sticker' or 'font'. Shows the file picker.
  // Returns { ok, canceled, added, errors }
  importAssets: async (type) => {
    if (!window.cjh) return NOT_AVAILABLE;
    try {
      const result = await window.cjh.invoke('asset:import', { type });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'The import failed.' };
      }
      if (result.canceled) return { ok: true, canceled: true, added: 0, errors: [] };

      if (type === 'font') await registerFonts(result.items);

      const key = type === 'font' ? 'fonts' : 'stickers';
      const known = new Set(get()[key].map((item) => item.key));
      const fresh = result.items.filter((item) => !known.has(item.key));
      const merged = [...get()[key], ...fresh].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      );
      set({ [key]: merged });

      return {
        ok: true,
        canceled: false,
        added: fresh.length,
        errors: (result.errors || []).map((item) => item.message)
      };
    } catch (error) {
      return { ok: false, message: error.message || 'The import failed.' };
    }
  },

  removeAsset: async (type, key) => {
    if (!window.cjh) return NOT_AVAILABLE;
    try {
      const result = await window.cjh.invoke('asset:remove', { type, key });
      if (!result || !result.ok) {
        return { ok: false, message: (result && result.message) || 'Could not remove it.' };
      }
      const list = type === 'font' ? 'fonts' : 'stickers';
      set({ [list]: get()[list].filter((item) => item.key !== key) });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message || 'Could not remove it.' };
    }
  }
}));

// Names of the imported fonts, for the font list
export const selectFontFamilies = (state) =>
  state.fonts.map((font) => (font.meta && font.meta.family) || font.name);
