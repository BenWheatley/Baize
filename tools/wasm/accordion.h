/* Accordion for the C search (core.h): the same moves, score and position name as the JavaScript ruleset
   (test/engine.test.js compares them). Cards are bytes: suit * 16 + rank. Only the top card of each pile ever matters,
   so a position is the line of those, left to right. A move is (jump of 1 or 3 places, the pile that moves). */

#define A_PILES 52

typedef struct { u8 n; u8 top[A_PILES]; } AGame;

static int a_match(u8 a, u8 b) { return (a >> 4) == (b >> 4) || (a & 15) == (b & 15); }

static int a_pack(const AGame *g, u8 *out) {
  out[0] = g->n;
  for (int i = 0; i < g->n; i++) out[1 + i] = g->top[i];
  return 1 + g->n;
}

static void a_unpack(const u8 *in, AGame *g) {
  g->n = in[0];
  for (int i = 0; i < g->n; i++) g->top[i] = in[1 + i];
}

static u64 a_key(const AGame *g) {
  u64 h = mix(0xacc0ULL + g->n);
  for (int i = 0; i < g->n; i++) h = mix(h ^ (u64)(g->top[i] + 1));
  return h | 1;
}

static int a_moves(const AGame *g, Move *out) {
  int n = 0;
  for (int p = 0; p < g->n; p++)
    for (int gap = 1; gap <= 3; gap += 2)
      if (gap <= p && a_match(g->top[p], g->top[p - gap])) { out[n].kind = (u8)gap; out[n].move = (u8)p; out[n].extra = 0; n++; }
  return n;
}

static void a_apply(AGame *g, Move m) {
  int p = m.move;
  g->top[p - m.kind] = g->top[p];
  for (int i = p; i + 1 < g->n; i++) g->top[i] = g->top[i + 1];
  g->n--;
}

/* Fewer piles is better; of equal positions, the one with more ways to go on. */
static int a_score(const AGame *g) {
  Move list[MAX_MOVES];
  return -100 * g->n + a_moves(g, list);
}

static int a_won(const void *p) { return ((const AGame *)p)->n == 1; }
static int a_moves_p(const void *p, Move *out) { return a_moves(p, out); }
static void a_apply_p(void *p, Move m) { a_apply(p, m); }
static u64 a_key_p(const void *p) { return a_key(p); }
static int a_score_p(const void *p) { return a_score(p); }
static int a_pack_p(const void *p, u8 *out) { return a_pack(p, out); }
static void a_unpack_p(const u8 *in, void *p) { a_unpack(in, p); }

/* The image: how many piles, then the top card of each. */
static void a_load(const u8 *image, void *p) {
  AGame *g = p;
  g->n = image[0];
  for (int i = 0; i < g->n; i++) g->top[i] = image[1 + i];
}

static const int a_defaults[32] = { 1 };

static const Rules accordion_rules = { sizeof(AGame), a_moves_p, a_apply_p, a_key_p, a_score_p, a_won, a_pack_p, a_unpack_p, a_load, a_defaults };
