"""Regenerates scipy.json, the reference values the fit tests compare against.
Run: pip install numpy scipy && python tests/fixtures/make_reference.py"""
import json, pathlib
import numpy as np
from scipy import stats
from scipy.optimize import curve_fit

rng = np.random.default_rng(1)
M = {
    "linear": (lambda x, a, b: a * x + b, (2.5, -3), np.linspace(0, 10, 12), 0.5),
    "proportional": (lambda x, a: a * x, (1.7,), np.linspace(1, 10, 9), 0.4),
    "poly2": (lambda x, a, b, c: a * x**2 + b * x + c, (0.5, -2, 4), np.linspace(-5, 8, 15), 0.6),
    "poly3": (lambda x, *p: np.polyval(p, x), (0.1, -1, 2, 5), np.linspace(100, 120, 20), 3),
    "poly6": (lambda x, *p: np.polyval(p, x), (0.01, 0, -0.3, 0.2, 2, -1, 3), np.linspace(-4, 4, 30), 0.3),
    "exp": (lambda x, a, b: a * np.exp(b * x), (100, -0.01), np.linspace(0, 500, 11), 1),
    "expoff": (lambda x, a, b, c: a * np.exp(b * x) + c, (-40, -0.3, 55), np.linspace(0, 15, 25), 0.7),
    "power": (lambda x, a, b: a * x**b, (3, 1.6), np.linspace(1, 50, 14), 5),
    "log": (lambda x, a, b: a * np.log(x) + b, (4, 2), np.linspace(1, 100, 20), 0.3),
    "gaussian": (lambda x, A, m, s, c: A * np.exp(-((x - m) ** 2) / (2 * s**2)) + c, (50, 532.3, 1.8, 7), np.linspace(520, 545, 60), 1.2),
    "lorentzian": (lambda x, A, m, g, c: A / (1 + ((x - m) / g) ** 2) + c, (-8, 0.2, 0.05, 10), np.linspace(-1, 1, 80), 0.2),
    "sine": (lambda x, A, w, p, c: A * np.sin(w * x + p) + c, (3, 12.5, 0.8, 20), np.linspace(0, 6, 90), 0.4),
    "logistic": (lambda x, L, k, m, c: c + L / (1 + np.exp(-k * (x - m))), (100, 1.4, 6, 3), np.linspace(0, 12, 20), 2),
    "michaelis": (lambda x, V, K: V * x / (K + x), (12, 3.5), np.array([0, 0.5, 1, 2, 4, 8, 16, 32.0]), 0.2),
}
out = {"fits": [], "t95": {str(d): stats.t.ppf(0.975, d) for d in (1, 2, 5, 10, 30, 200)}}
for name, (f, p, x, noise) in M.items():
    y = f(x, *p) + rng.normal(0, noise, len(x))
    sigma = noise * rng.uniform(0.5, 1.5, len(x))
    for s in (None, sigma):
        popt, cov = curve_fit(f, x, y, p0=[v or 0.1 for v in p], sigma=s, absolute_sigma=s is not None, maxfev=100000, ftol=1e-14, xtol=1e-14, gtol=1e-14)
        if name.startswith("poly"):  # curve_fit's finite differences lose digits here; solve directly
            popt, cov = np.polyfit(x, y, len(p) - 1, w=None if s is None else 1 / s, cov=True if s is None else "unscaled")
        r = (y - f(x, *popt)) / (1 if s is None else s)
        out["fits"].append(dict(model=name, x=x.tolist(), y=y.tolist(), sigma=None if s is None else s.tolist(),
                                p=popt.tolist(), se=np.sqrt(np.diag(cov)).tolist(), sse=float(r @ r)))
pathlib.Path(__file__).with_name("scipy.json").write_text(json.dumps(out))
