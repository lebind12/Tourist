export function matchesGatewayPath({ type, value }, pathname) {
  switch (type) {
    case 'Exact':
      return pathname === value;
    case 'PathPrefix': {
      const prefix = value.replace(/\/$/, '');
      return pathname === prefix || pathname.startsWith(prefix + '/');
    }
    case 'RegularExpression':
      return new RegExp(value).test(pathname);
    default:
      return false;
  }
}
