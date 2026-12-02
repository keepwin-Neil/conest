import {ref, watch} from 'vue';
import {defineStore} from 'pinia';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'conest.web.theme.v1';
const SIDEBAR_STORAGE_KEY = 'conest.web.sidebarCollapsed.v1';

function readInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // Ignore restricted storage environments.
  }
  return 'light';
}

function readInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function applyThemeToDocument(mode: ThemeMode) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = mode;
  }
}

export const useThemeStore = defineStore('theme', () => {
  const mode = ref<ThemeMode>(readInitialTheme());
  const sidebarCollapsed = ref<boolean>(readInitialCollapsed());
  const commandPaletteOpen = ref(false);

  applyThemeToDocument(mode.value);

  watch(mode, next => {
    applyThemeToDocument(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors.
    }
  });

  watch(sidebarCollapsed, next => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage write errors.
    }
  });

  function setTheme(next: ThemeMode) {
    mode.value = next;
  }

  function toggleTheme() {
    mode.value = mode.value === 'dark' ? 'light' : 'dark';
  }

  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value;
  }

  function openCommandPalette() {
    commandPaletteOpen.value = true;
  }

  function closeCommandPalette() {
    commandPaletteOpen.value = false;
  }

  return {
    mode,
    sidebarCollapsed,
    commandPaletteOpen,
    setTheme,
    toggleTheme,
    toggleSidebar,
    openCommandPalette,
    closeCommandPalette,
  };
});
