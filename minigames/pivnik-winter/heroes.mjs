export const heroes = [
  null,
  {
    name: 'Кирилл',
    action: 'Сгустки тьмы',
    special: 'Чёрная орбита',
    art: 'effects5',
    speed: 12,
    gap: 25,
    power: 1,
    energy: 3.6,
    stride: 4.5,
    superPower: 3,
  },
  {
    name: 'Спортсменка',
    action: 'Парные искры',
    special: 'Финишная прямая',
    art: 'magic1',
    speed: 14,
    gap: 21,
    power: 0.42,
    energy: 3.1,
    stride: 4,
    superPower: 13,
  },
  {
    name: 'Репортёр',
    action: 'Звуковой импульс',
    special: 'Прямой эфир',
    art: 'magic2',
    speed: 13,
    gap: 24,
    power: 1.04,
    energy: 3.8,
    stride: 4.6,
    superPower: 3.4,
  },
  {
    name: 'Рокерша',
    action: 'Веер звука',
    special: 'На бис',
    art: 'magic3',
    speed: 12,
    gap: 28,
    power: 0.67,
    energy: 4.1,
    stride: 4.8,
    superPower: 5.7,
  },
  {
    name: 'Скейтер',
    action: 'Диск и удар доской',
    special: 'Кикфлип',
    art: 'magic4',
    speed: 14,
    gap: 30,
    power: 1.04,
    energy: 4.2,
    stride: 6,
    melee: 91,
    closePower: 2,
    superPower: 4.5,
  },
  {
    name: 'Пивовар',
    action: 'Пенная дуга',
    special: 'Срыв крана',
    art: 'magic5',
    speed: 13,
    gravity: 0.108,
    gap: 33,
    power: 1.46,
    energy: 4.6,
    stride: 5.4,
    superPower: 1.55,
  },
  {
    name: 'Монахиня',
    action: 'Импульс и двойка',
    special: 'Последний гонг',
    art: 'magic6',
    speed: 13,
    gap: 24,
    power: 1.04,
    energy: 3.7,
    stride: 4.7,
    melee: 86,
    closePower: 0.98,
    superPower: 13,
  },
  {
    name: 'Громила',
    action: 'Глыба и апперкот',
    special: 'Разлом',
    art: 'magic7',
    speed: 10,
    gap: 36,
    power: 1.56,
    energy: 5.1,
    stride: 5.5,
    melee: 97,
    closePower: 2.55,
    superPower: 4.4,
  },
  {
    name: 'Монах',
    action: 'Энергетические чётки',
    special: 'Тихая буря',
    art: 'magic8',
    speed: 16,
    gap: 23,
    power: 0.97,
    energy: 3.5,
    stride: 6.5,
    superPower: 2.7,
  },
];
export function heroFor(id) {
  return Number.isInteger(id) && heroes[id] ? heroes[id] : heroes[1];
}
export function closeGesture(p, point) {
  const reach = heroFor(p.id).melee;
  return !!reach && Math.hypot(point.x - p.x, point.y - (p.y - 50)) <= reach;
}
export function flightAngle(dx, dy, speed, gravity) {
  if (!gravity || Math.abs(dx) < 0.01) return Math.atan2(dy, dx);
  // Solve the low arc in screen coordinates. The discrete integrator uses a half-step of gravity.
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * dx * dx - 2 * dy * v2);
  if (disc < 0) return Math.atan2(dy, dx);
  const rise = (v2 - Math.sqrt(disc)) / (gravity * Math.abs(dx));
  return Math.atan2(-rise, Math.sign(dx));
}
