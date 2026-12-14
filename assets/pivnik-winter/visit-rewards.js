export const VISIT_REWARDS = Object.freeze([
  Object.freeze({ visits: 3, title: 'Новогодняя рамка', frame: 'visit-frost' }),
  Object.freeze({ visits: 5, title: '100 бонусов', bonus: 100 }),
  Object.freeze({ visits: 10, title: '1 литр пива бесплатно', pickup: '1 литр пива' }),
  Object.freeze({ visits: 20, title: 'Комбо «Пицца и пиво»', pickup: 'Комбо «Пицца и пиво»' }),
  Object.freeze({ visits: 25, title: 'Соратник Пивника', frame: 'visit-aurora',
    frameTitle: 'Северное сияние', bonus: 100, pickup: '3 литра пива', achievement: 'pivnik-visit-companion' })
]);
