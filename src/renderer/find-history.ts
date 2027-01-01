// Oldest first.
export let readFinds = (): string[] => {
  try { let value = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(value) ? value.filter(item => typeof item === 'string') : [] }
  catch { return [] }
}
export let saveFind = (text: string) => localStorage.setItem(key, JSON.stringify([...readFinds().filter(item => item !== text), text].slice(-100)))

let key = 'find-history'
