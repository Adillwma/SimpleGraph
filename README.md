<div align="center">

# SimpleGraph
### Author: Adill Al-Ashgar
#### Paste your data, get a publication-ready plot. No code needed.

<img src="Images/SimpleGraph%20Logo.png" width="200">

</div>

<div align="center"><img src="Images/SimpleGraph_GUIV2.png" width="900" alt="SimpleGraph with a data table on the left, a figure with two fitted curves in the middle and its options on the right"></div>

SimpleGraph is a small desktop app for turning measurements into figures: in the lab while the experiment is running, or at a desk while writing the paper.

## Three steps

1. **Paste.** Copy cells from Excel, Origin or a text file and press <kbd>Ctrl</kbd>+<kbd>V</kbd>. Headers, X, Y and error columns are recognised. You can also open or drop CSV, TSV, TXT and XLSX files, or type.
2. **Click what you want to change.** Click a label to rewrite it, a curve to restyle it, or a point to leave it out. Drag the legend to move it. Drag across the plot to zoom.
3. **Export** with <kbd>Ctrl</kbd>+<kbd>E</kbd>, or copy the figure with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>.

## What it does

- **Plots:** points, lines, steps, areas, bars, histograms and box plots, with any number of series, X and Y error bars, a second Y axis, log axes, and dates or text on the X axis.
- **Fits:** linear, polynomial, exponential, power, logarithmic, sigmoid, Michaelis–Menten, Gaussian, Lorentzian, sine, or your own formula. Each gives parameters with standard errors, R², reduced χ², 95 % confidence bands and residuals. Starting values are found for you.
- **Calculated columns:** for example `B / 2.5`, `ln(C)`, or `mean(B, C, D)` and `sd(B, C, D)` for replicates.
- **Export:** PDF and SVG (vector), PNG and TIFF at any resolution, at the exact size in millimetres. The data can be saved beside the figure as CSV.
- **Live files:** open a file an instrument is writing and choose *Follow file* to keep the plot up to date.
- **Text:** `x^2`, `H_2O`, `V_{max}`, `10^{-3}` and `\mu` work in every label.

### Made to be trusted

- A cell that isn't a number turns red and is listed below the plot. Nothing is dropped in silence.
- The screen and every export are drawn from the same description, so what you see is what you get.
- Saving data beside a figure never replaces an existing file.
- You are asked before unsaved work is closed or replaced, and before data is deleted or pasted over.
- Everything can be undone, and your work is still there after closing the app.
- A fit that fails or is doubtful says so, and why.

### How fits are calculated

Fits minimise squared residuals in Y. If a series has Y errors on every point, points are weighted by 1/σ² and the errors are taken as real standard deviations (`absolute_sigma=True` in SciPy). Otherwise all points count equally and the uncertainties come from the scatter. X errors are drawn but not used. Results are tested against SciPy for every model.

## Install

Installers for Windows, macOS and Linux are built by GitHub Actions and attached to [Releases](https://github.com/Adillwma/SimpleGraph/releases) for each version tag. They are not code-signed yet, so Windows and macOS show a warning the first time.

Raw-data `.txt` files saved by version 1 can be opened directly. Version 1 itself, written in Python, is in [`legacy/`](legacy).

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or later, [Rust](https://rustup.rs), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
npm install
```

```bash
npm run app
```

| Command | What it does |
|---|---|
| `npm run app` | Run the desktop app while developing |
| `npm run app:build` | Build an installer |
| `npm run dev` | Run the interface in a browser at `localhost:1420` |
| `npm test` | Test fitting, importing and plotting |
| `npm run build && npm run e2e` | Test the interface in a real browser (needs Playwright) |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Test file handling |

`src/core` holds the calculations and drawing and knows nothing about the interface. `src/ui` is the interface (React). `src-tauri` is the desktop shell (Rust), which does all file access.

# License
This project is not currently licensed. Please contact for more information.

# Contributions
Contributions to this codebase are welcome! If you encounter any issues, bugs or have suggestions for improvements please open an issue or a pull request on the [GitHub repository](https://github.com/Adillwma/SimpleGraph).

# Contact
For any further inquiries or for assistance in running the simulation, please feel free to reach out to me at adill@neuralworkx.com.

Figures use the bundled Liberation fonts, under the licence in [`public/fonts/LICENSE.txt`](public/fonts/LICENSE.txt).
