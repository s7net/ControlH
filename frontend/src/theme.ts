/** Theme: dark (the approved design) or light. Persisted per browser. */
export type Theme = 'dark' | 'light'

const KEY = 'hector.theme'

export function getTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

const MENU_KEY = 'hector.menu'

/** The project menu on wide screens: on the left, there with icons only, or on top. */
export type MenuPlace = 'side' | 'mini' | 'top'

export const getMenu = () => (document.documentElement.dataset.menu ?? 'side') as MenuPlace

export function setMenu(place: MenuPlace) {
  document.documentElement.dataset.menu = place
  try {
    localStorage.setItem(MENU_KEY, place)
  } catch {
    /* private mode: it just won't persist */
  }
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'light') root.dataset.theme = 'light'
  else delete root.dataset.theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', theme === 'light' ? '#FAFAFA' : '#000000')
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === 'light' ? 'dark' : 'light'
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* private mode: the theme just won't persist */
  }
  applyTheme(next)
  return next
}
