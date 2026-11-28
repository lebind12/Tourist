export const panelSpring = { type: "spring", stiffness: 335, damping: 35, mass: 0.87 } as const;
export const loginSpring = { type: "spring", stiffness: 320, damping: 28, mass: 0.83 } as const;

export const cartMotion = {
  entry: { type: "spring", stiffness: 470, damping: 29, mass: 0.84 },
  recoil: { type: "spring", stiffness: 430, damping: 16, mass: 0.67 },
  badge: { type: "spring", stiffness: 590, damping: 19, mass: 0.55 },
  flightSeconds: 0.68,
  pressPx: 9,
  reboundPx: 13,
} as const;
