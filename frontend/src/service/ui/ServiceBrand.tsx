import { Waves } from "lucide-react";
import { Link } from "react-router";

export function ServiceBrand() {
  return <Link to="/" className="service-brand" aria-label="Tourist 메인으로">
    <span><Waves size={20} aria-hidden /></span><strong>Tourist</strong><small>데모 서비스</small>
  </Link>;
}

export function ShoreArt() {
  return <div className="shore-art" aria-hidden="true"><i /><b /><span /></div>;
}
