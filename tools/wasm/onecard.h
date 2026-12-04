/* Beleaguered Castle and Baker's Dozen for the C search (core.h): the same moves, score and position name as the
   JavaScript rulesets (test/engine.test.js compares them). Cards are bytes: suit * 16 + rank (rank 1 to 13). One card
   at a time goes to a foundation or onto a card one rank higher of any suit; the games differ in how many columns they
   have and in whether an empty column takes a card (`gaps`), which a position carries. */

#define O_MAX_COLUMNS 13
#define O_CAP 40                  /* a column that the page sends is at most this long; the search only gets longer by sorting */
#define O_HOMES 4

enum { O_TO_HOME = 0, O_TO_COLUMN = 1 };      /* a move is (kind, from * 16 + to); to is 0 for a foundation */

typedef struct {
  u8 cols, gaps;
  u8 len[O_MAX_COLUMNS];
  u8 col[O_MAX_COLUMNS][O_CAP];
  u8 home[O_HOMES];               /* suit * 16 + top rank, or 0, in the order the foundations were started */
} OGame;

/* ---- packing: the shape, the lengths, the foundations and then the cards of the columns ---- */

static int o_pack(const OGame *g, u8 *out) {
  int n = 0;
  out[n++] = g->cols; out[n++] = g->gaps;
  for (int i = 0; i < g->cols; i++) out[n++] = g->len[i];
  for (int i = 0; i < O_HOMES; i++) out[n++] = g->home[i];
  for (int i = 0; i < g->cols; i++) for (int j = 0; j < g->len[i]; j++) out[n++] = g->col[i][j];
  return n;
}

static void o_unpack(const u8 *in, OGame *g) {
  int n = 0;
  g->cols = in[n++]; g->gaps = in[n++];
  for (int i = 0; i < g->cols; i++) g->len[i] = in[n++];
  for (int i = 0; i < O_HOMES; i++) g->home[i] = in[n++];
  for (int i = 0; i < g->cols; i++) for (int j = 0; j < g->len[i]; j++) g->col[i][j] = in[n++];
}

/* ---- the position's name and score ---- */

static u64 o_key(const OGame *g) {
  u64 h = mix(0x0c0ffee0ULL + g->cols);
  for (int i = 0; i < g->cols; i++) {
    h = mix(h ^ (u64)(g->len[i] + 1));
    for (int j = 0; j < g->len[i]; j++) h = mix(h ^ (u64)(g->col[i][j] + 1));
  }
  for (int i = 0; i < O_HOMES; i++) h = mix(h ^ (u64)(g->home[i] + 1000));
  return h | 1;                  /* never zero, which marks an empty slot */
}

static int o_home_total(const OGame *g) {
  int n = 0;
  for (int i = 0; i < O_HOMES; i++) n += g->home[i] & 15;
  return n;
}

/* Cards home count twice; each card with a bigger one on top of it, in its column, counts against. */
static int o_score(const OGame *g) {
  int trapped = 0;
  for (int i = 0; i < g->cols; i++)
    for (int j = 0; j < g->len[i]; j++)
      for (int k = j + 1; k < g->len[i]; k++) if ((g->col[i][k] & 15) > (g->col[i][j] & 15)) trapped++;
  return 2 * o_home_total(g) - trapped;
}

/* ---- moves ---- */

/* The first foundation that takes this card, or -1. */
static int o_home_for(const OGame *g, u8 c) {
  int suit = c >> 4, rank = c & 15;
  for (int i = 0; i < O_HOMES; i++) {
    if (rank == 1 ? g->home[i] == 0 : g->home[i] && (g->home[i] >> 4) == suit && (g->home[i] & 15) == rank - 1) return i;
  }
  return -1;
}

static int o_moves(const OGame *g, Move *out) {
  int n = 0;
  for (int from = 0; from < g->cols; from++) {                            /* home first */
    if (!g->len[from]) continue;
    if (o_home_for(g, g->col[from][g->len[from] - 1]) >= 0) { out[n].kind = O_TO_HOME; out[n].move = (u8)(from * 16); out[n].extra = 0; n++; }
  }
  for (int from = 0; from < g->cols; from++) {                            /* then onto a card, or into one empty column */
    if (!g->len[from]) continue;
    int c = g->col[from][g->len[from] - 1], single = g->len[from] == 1, spare = 0;
    for (int to = 0; to < g->cols; to++) {
      if (to == from) continue;
      if (g->len[to]) {
        if ((g->col[to][g->len[to] - 1] & 15) != (c & 15) + 1) continue;
      } else {
        if (!g->gaps || single || spare) continue;                        /* a lone card gains nothing from a bare column */
        spare = 1;
      }
      out[n].kind = O_TO_COLUMN; out[n].move = (u8)(from * 16 + to); out[n].extra = 0; n++;
    }
  }
  return n;
}

static void o_apply(OGame *g, Move m) {
  int from = m.move >> 4, to = m.move & 15;
  u8 c = g->col[from][--g->len[from]];
  if (m.kind == O_TO_HOME) g->home[o_home_for(g, c)] = c;
  else g->col[to][g->len[to]++] = c;
}

/* ---- the interface of core.h ---- */

static int o_won(const void *p) { return o_home_total(p) == 52; }
static int o_moves_p(const void *p, Move *out) { return o_moves(p, out); }
static void o_apply_p(void *p, Move m) { o_apply(p, m); }
static u64 o_key_p(const void *p) { return o_key(p); }
static int o_score_p(const void *p) { return o_score(p); }
static int o_pack_p(const void *p, u8 *out) { return o_pack(p, out); }
static void o_unpack_p(const u8 *in, void *p) { o_unpack(in, p); }

/* The image: the lengths of the columns, the foundations (the top card of each, or 0) and then the cards of the columns. */
static void o_load(const u8 *image, OGame *g, int cols, int gaps) {
  int n = 0;
  g->cols = (u8)cols; g->gaps = (u8)gaps;
  for (int i = 0; i < cols; i++) g->len[i] = image[n++];
  for (int i = 0; i < O_HOMES; i++) g->home[i] = image[n++];
  for (int i = 0; i < cols; i++) for (int j = 0; j < g->len[i]; j++) g->col[i][j] = image[n++];
}
static void castle_load(const u8 *image, void *p) { o_load(image, p, 8, 1); }
static void bakers_load(const u8 *image, void *p) { o_load(image, p, 13, 0); }

static const int o_defaults[32] = { 1 };                   /* one search, each move deeper costs one, as in the JavaScript one */

static const Rules castle_rules = { sizeof(OGame), o_moves_p, o_apply_p, o_key_p, o_score_p, o_won, o_pack_p, o_unpack_p, castle_load, o_defaults };
static const Rules bakers_rules = { sizeof(OGame), o_moves_p, o_apply_p, o_key_p, o_score_p, o_won, o_pack_p, o_unpack_p, bakers_load, o_defaults };
