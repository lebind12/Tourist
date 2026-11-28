import type { ComponentPropsWithoutRef } from "react";

type ButtonProps = ComponentPropsWithoutRef<"button">;
type ButtonVariant = "primary" | "secondary" | "text" | "danger";

export function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps & {
  variant?: ButtonVariant;
}) {
  return <button {...props} type={type} className={`ui-button ${className}`} data-variant={variant} />;
}

export function Chip({ pressed, className = "", ...props }: ButtonProps & { pressed?: boolean }) {
  return <Button {...props} variant="secondary" aria-pressed={pressed} className={`ui-chip ${className}`} />;
}
