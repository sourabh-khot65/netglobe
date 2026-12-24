import { BlockList, isIP } from 'node:net'

const ranges = {
  unspecified: ['0.0.0.0/8', '::/128'],
  loopback: ['127.0.0.0/8', '::1/128'],
  private: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
  'link-local': ['169.254.0.0/16', 'fe80::/10'],
  cgnat: ['100.64.0.0/10'],
  // broadcast has no scope of its own; it is local traffic to many, like multicast
  multicast: ['224.0.0.0/4', '255.255.255.255/32', 'ff00::/8'],
}

const lists = Object.entries(ranges).map(([scope, cidrs]) => {
  const list = new BlockList()
  for (const cidr of cidrs) {
    const [network, prefix] = cidr.split('/')
    list.addSubnet(network, Number(prefix), isIP(network) === 4 ? 'ipv4' : 'ipv6')
  }
  return [scope, list]
})

// Returns null when the text is not an IP address.
export function classify(text) {
  let addr = String(text).split('%')[0] // a zone id names a local interface, it is not part of the address
  let family = isIP(addr)
  if (!family) return null
  if (family === 6) {
    // The URL parser gives one canonical spelling, with an IPv4-mapped address as ::ffff:hhhh:hhhh.
    addr = new URL(`http://[${addr}]`).hostname.slice(1, -1)
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(addr)
    if (mapped) {
      const high = parseInt(mapped[1], 16)
      const low = parseInt(mapped[2], 16)
      addr = [high >> 8, high & 255, low >> 8, low & 255].join('.')
      family = 4
    }
  }
  const type = family === 4 ? 'ipv4' : 'ipv6'
  const scope = lists.find(([, list]) => list.check(addr, type))?.[0] ?? 'public'
  return { scope, family, addr }
}
