/* Cœur du solveur de tissu du Hero (XPBD, petits pas, Gauss-Seidel).
   Compilé à la volée par tissu.py. Repère monde : mètres, y vers le haut, z vers l'avant. */
#include <math.h>
#include <string.h>

typedef double R;

/* Obstacle : 24 réels. [0] genre, [1] frottement, puis selon le genre :
   0 sol     : [2] y
   1 boîte   : [2..4] centre, [5..7] demi-côtés, [8] arrondi, [9] marge, [10..18] rotation monde→boîte, [19..21] origine
   2 montant : [2] demi-largeur, [3] nombre de points, puis y dans prof[0..], z dans prof[16..] */
#define TAILLE 64

static void frotte(R *q, const R *p, const R *n, R prof, R mu) {
  R d[3] = {q[0] - p[0], q[1] - p[1], q[2] - p[2]};
  R dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  R t[3] = {d[0] - dn * n[0], d[1] - dn * n[1], d[2] - dn * n[2]};
  R l = sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2]);
  R k = l > 1e-12 ? mu * prof / l : 1;
  if (k > 1) k = 1;
  for (int a = 0; a < 3; a++) q[a] -= t[a] * k;
}

static void obstacle(const R *o, R *q, const R *p) {
  int genre = (int)o[0];
  if (genre == 0) {
    if (q[1] < o[2]) {
      R prof = o[2] - q[1], n[3] = {0, 1, 0};
      q[1] = o[2];
      frotte(q, p, n, prof + 2e-5, o[1]);
    }
  } else if (genre == 1) {
    const R *c = o + 2, *h = o + 5, *M = o + 10, *g = o + 19;
    R w[3] = {q[0] - g[0], q[1] - g[1], q[2] - g[2]}, d[3], a[3], e = 0, m = -1e9;
    int am = 0;
    for (int i = 0; i < 3; i++) {
      d[i] = M[3 * i] * w[0] + M[3 * i + 1] * w[1] + M[3 * i + 2] * w[2] - c[i];
      a[i] = fabs(d[i]) - (h[i] - o[8]);
      if (a[i] > o[8] + o[9]) return;
      if (a[i] > 0) e += a[i] * a[i];
      if (a[i] > m) { m = a[i]; am = i; }
    }
    e = sqrt(e);
    R dist = e + (m < 0 ? m : 0) - o[8] - o[9];
    if (dist >= 0) return;
    R nl[3] = {0, 0, 0}, n[3];
    if (e > 1e-9) for (int i = 0; i < 3; i++) nl[i] = (a[i] > 0 ? a[i] / e : 0) * (d[i] < 0 ? -1 : 1);
    else nl[am] = d[am] < 0 ? -1 : 1;
    for (int i = 0; i < 3; i++) n[i] = M[i] * nl[0] + M[3 + i] * nl[1] + M[6 + i] * nl[2];
    for (int i = 0; i < 3; i++) q[i] -= n[i] * dist;
    frotte(q, p, n, -dist + 1e-5, o[1]);
  } else {
    int k = (int)o[3];
    const R *y = o + 4, *z = o + 20;
    if (fabs(q[0]) >= o[2] || q[1] > y[k - 1]) return;
    R zf = z[0];
    for (int i = 1; i < k; i++)
      if (q[1] > y[i - 1]) {
        R u = (q[1] - y[i - 1]) / (y[i] - y[i - 1]);
        zf = z[i - 1] + (u > 1 ? 1 : u) * (z[i] - z[i - 1]);
      }
    R pz = zf - q[2], px = o[2] - fabs(q[0]);
    if (pz <= 0) return;
    if (px < pz) q[0] += q[0] < 0 ? -px : px;
    else q[2] += pz < 0.004 ? pz : 0.004;
  }
}

static void distances(R *q, int n, const int *e, const R *l, R k) {
  for (int c = 0; c < n; c++) {
    R *a = q + 3 * e[2 * c], *b = q + 3 * e[2 * c + 1];
    R d[3] = {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
    R r = sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) + 1e-12, s = (r - l[c]) / r * 0.5 * k;
    for (int i = 0; i < 3; i++) { a[i] -= d[i] * s; b[i] += d[i] * s; }
  }
}

/* Le sommet du dessus reste à `ecart` au-dessus du triangle du dessous. */
static void separe(R *q, int n, const int *s, const int *t, const R *w, R ecart) {
  for (int c = 0; c < n; c++) {
    R *p = q + 3 * s[c], *A = q + 3 * t[3 * c], *B = q + 3 * t[3 * c + 1], *C = q + 3 * t[3 * c + 2];
    const R *u = w + 3 * c;
    R x[3], y[3], m[3], d = 0;
    for (int i = 0; i < 3; i++) { x[i] = C[i] - A[i]; y[i] = B[i] - A[i]; }
    m[0] = x[1] * y[2] - x[2] * y[1]; m[1] = x[2] * y[0] - x[0] * y[2]; m[2] = x[0] * y[1] - x[1] * y[0];
    R l = sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]) + 1e-15;
    for (int i = 0; i < 3; i++) { m[i] /= l; d += (p[i] - u[0] * A[i] - u[1] * B[i] - u[2] * C[i]) * m[i]; }
    if (d >= ecart) continue;
    R k = ecart - d;
    if (k > 0.003) k = 0.003;
    R s2 = 1 + u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    for (int i = 0; i < 3; i++) {
      R c0 = k * m[i] / s2;
      p[i] += c0; A[i] -= c0 * u[0]; B[i] -= c0 * u[1]; C[i] -= c0 * u[2];
    }
  }
}

void normales(int n, const R *p, int nt, const int *t, R *out) {
  memset(out, 0, sizeof(R) * 3 * n);
  for (int c = 0; c < nt; c++) {
    const R *A = p + 3 * t[3 * c], *B = p + 3 * t[3 * c + 1], *C = p + 3 * t[3 * c + 2];
    R x[3], y[3], m[3];
    for (int i = 0; i < 3; i++) { x[i] = B[i] - A[i]; y[i] = C[i] - A[i]; }
    m[0] = x[1] * y[2] - x[2] * y[1]; m[1] = x[2] * y[0] - x[0] * y[2]; m[2] = x[0] * y[1] - x[1] * y[0];
    for (int k = 0; k < 3; k++) for (int i = 0; i < 3; i++) out[3 * t[3 * c + k] + i] += m[i];
  }
  for (int i = 0; i < n; i++) {
    R *m = out + 3 * i, l = sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]) + 1e-15;
    m[0] /= l; m[1] /= l; m[2] /= l;
  }
}

/* Un pas de temps. q et nm : tampons de 3n réels. */
void pas(int n, R *p, R *v, R *q, R *nm, R dt, const R *but, const R *omega, R g, R air, R frein,
         int ne, const int *e, const R *le, int nf, const int *f, const R *lf, R kf,
         int nc, const int *cs, const int *ct, const R *cw, R ecart, int no, const R *obs) {
  for (int i = 0; i < n; i++) {
    R *a = p + 3 * i, *b = v + 3 * i, *c = q + 3 * i, *m = nm + 3 * i;
    R vn = b[0] * m[0] + b[1] * m[1] + b[2] * m[2], tr = air * fabs(vn) * vn, w = omega[i] * dt, k = w * w / (1 + w * w);
    for (int j = 0; j < 3; j++) {
      b[j] += dt * ((j == 1 ? -9.81 * g : 0) - tr * m[j]);
      c[j] = a[j] + dt * b[j];
      c[j] += (but[3 * i + j] - c[j]) * k;
    }
  }
  distances(q, nf, f, lf, kf);
  distances(q, ne, e, le, 1.0);
  separe(q, nc, cs, ct, cw, ecart);
  for (int o = 0; o < no; o++)
    for (int i = 0; i < n; i++) obstacle(obs + TAILLE * o, q + 3 * i, p + 3 * i);
  R f1 = 1 - frein * dt;
  for (int i = 0; i < n; i++) {
    R *a = p + 3 * i, *b = v + 3 * i, *c = q + 3 * i, l = 0;
    for (int j = 0; j < 3; j++) { b[j] = (c[j] - a[j]) / dt; l += b[j] * b[j]; }
    l = sqrt(l);
    R s = (l > 9 ? 9 / l : 1) * f1;
    for (int j = 0; j < 3; j++) { b[j] *= s; a[j] = c[j]; }
  }
}

/* Mise à plat : ressorts et couches seuls, épaisseur amortie. */
void detend(int n, R *p, R *v, int iters, R ecrase, int ne, const int *e, const R *le, int nf, const int *f, const R *lf,
            R kf, int nc, const int *cs, const int *ct, const R *cw, R ecart) {
  for (int k = 0; k < iters; k++) {
    for (int i = 0; i < 3 * n; i++) { R a = p[i]; p[i] = a + 0.9 * v[i]; if (i % 3 == 2) p[i] *= ecrase; v[i] = a; }
    distances(p, nf, f, lf, kf);
    distances(p, ne, e, le, 1.0);
    distances(p, ne, e, le, 1.0);
    if (nc) separe(p, nc, cs, ct, cw, ecart);
    for (int i = 0; i < 3 * n; i++) v[i] = p[i] - v[i];
  }
}
