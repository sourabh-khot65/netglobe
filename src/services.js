const names = {
  tcp: {
    21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 143: 'IMAP',
    443: 'HTTPS', 445: 'SMB', 465: 'SMTPS', 587: 'SMTP', 853: 'DNS over TLS', 993: 'IMAPS', 995: 'POP3S',
    1883: 'MQTT', 3306: 'MySQL', 3389: 'RDP', 5222: 'XMPP', 5223: 'Apple Push', 5228: 'Google Push',
    5432: 'PostgreSQL', 6379: 'Redis', 8080: 'HTTP', 8443: 'HTTPS', 8883: 'MQTT over TLS', 27017: 'MongoDB',
  },
  udp: {
    53: 'DNS', 67: 'DHCP', 68: 'DHCP', 123: 'NTP', 137: 'NetBIOS', 443: 'HTTPS (QUIC)', 500: 'IPsec',
    853: 'DNS over QUIC', 1900: 'SSDP', 3478: 'STUN', 4500: 'IPsec', 5353: 'mDNS', 51820: 'WireGuard',
  },
}

export function serviceName(proto, port) {
  const table = names[proto]
  return table && Object.hasOwn(table, port) ? table[port] : null
}
