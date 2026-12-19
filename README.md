# Skeye

I built Skeye with AI assistance to learn how browser fingerprinting works and how much a Chrome extension can hide. It changes selected signals, like canvas and audio readings, and lets me compare what a site could see before and after protection.

![Skeye Laboratory showing canvas readings staying the same on a simulated reload and changing for a different site or session](docs/skeye-lab.png)

## Install

1. Download or clone this repository and open `chrome://extensions`.
2. Turn on **Developer mode**, click **Load unpacked**, and select the `extension` folder.
3. Pin **Skeye** and reload any tabs that were already open. No build step is needed.

## Try it

- **On a website:** Open Skeye from the toolbar and click **Scan what this site sees**. Use the dropdown to change protection for that site.
- **In the lab:** Open **Laboratory**, choose **Balanced**, turn on **Compare site and session scenarios**, and click **Run analysis**. Look for signals that stay the same on a reload but change with a different site or session.
- **To share results:** Choose **Export summary**. Unlike the full JSON report, it leaves out raw fingerprint readings and hostnames.

Skeye runs locally and doesn't upload scan data. It doesn't hide your IP or make you anonymous; some browser signals are still visible.

[How it works and how to run the tests](docs/technical-notes.md) · [MIT License](LICENSE)
