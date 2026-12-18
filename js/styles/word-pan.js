// "Word Pan": the text out of the motion graphics guide's Circle Swipe example,
// plus a matching in.
//
// Out: each word slides right by OUT_START em * (e^(age / TAU) - 1), speeding
// up, and is cut once it has travelled CUT em. The word before it starts
// STAGGER later, so the last word leaves first and the gaps widen.
// In: the out played backwards. Each word cuts in CUT em to the right of its
// place and glides left, slowing down into position; the first word comes
// first and the wide gaps close up. (A slide in from the left, keeping the pan
// going one way, was tried: it pushes the words into each other.)
// Always word by word. White throughout. Measured at 60 fps: all six words of
// the reference fit this curve within about 1 px.

const STAGGER = 3.1 / 60;
const TAU = 0.245;
const OUT_START = 0.033;  // em
const CUT = 0.95;         // em
const CUT_AGE = TAU * Math.log(CUT / OUT_START + 1); // ~0.83 s

const travel = (age, L) => OUT_START * L.px * (Math.exp(age / TAU) - 1);

export const wordPan = {
  id: 'word-pan',
  name: 'Word Pan',
  usesMode: false,

  in: {
    length: (L) => (L.words.length ? (L.words.length - 1) * STAGGER + CUT_AGE : 0),
    at(w, t, L) {
      const age = t - w.index * STAGGER + 1e-6;
      if (age < 0) return { hidden: true };
      if (age >= CUT_AGE) return null;
      return { dx: travel(CUT_AGE - age, L) };
    },
  },

  out: {
    length: (L) => (L.words.length ? (L.words.length - 1) * STAGGER + CUT_AGE : 0),
    at(w, t, L) {
      const age = t - (L.words.length - 1 - w.index) * STAGGER + 1e-6;
      if (age <= 0) return null;
      if (age >= CUT_AGE) return { hidden: true };
      return { dx: travel(age, L) };
    },
  },
};
