import { Resolver } from 'node:dns/promises'

// Reverse DNS. Each lookup tells the user's DNS resolver which address they talk to,
// so this is only created with --names.
export function createNames({ reverse } = {}) {
  if (!reverse) {
    const resolver = new Resolver({ timeout: 2000, tries: 1 })
    reverse = addr => resolver.reverse(addr)
  }
  const cache = new Map() // addr -> name, or null while pending and when there is none
  const waiting = []
  let active = 0

  function next() {
    while (active < 5 && waiting.length) {
      const addr = waiting.shift()
      active++
      Promise.resolve()
        .then(() => reverse(addr))
        .then(found => cache.set(addr, found[0] ?? null), () => {})
        .then(() => {
          active--
          next()
        })
    }
  }

  return {
    // Answers at once from the cache; a new address is queued and has its name by a later snapshot.
    lookup(addr) {
      if (!cache.has(addr)) {
        cache.set(addr, null)
        waiting.push(addr)
        next()
      }
      return cache.get(addr)
    },
  }
}
