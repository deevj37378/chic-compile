/**
 * How long to wait before poll number `n` (0 = the first) of a try-on.
 * A try-on usually finishes in 5 to 20 s, so the early polls are close together. Clothsy
 * allows 30 polls a minute per try-on: this schedule makes at most 28 in any first minute.
 */
export const pollDelay = (n: number) => (n === 0 ? 3000 : n < 10 ? 1200 : 2500);
