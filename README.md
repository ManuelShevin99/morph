# MorphKit

A free, open-source file converter for Windows and Mac. Everything happens on your own computer; nothing is uploaded.

![MorphKit](docs/morphkit.png)

## Download

**Windows:** [get MorphKit from the Microsoft Store](https://apps.microsoft.com/detail/9P6ZRPQQDDNJ). This is the easiest way: Microsoft signs it and the Store keeps it up to date.

**Mac, or Windows without the Store:** get the newest file from the [Releases page](https://github.com/ManuelShevin99/morphkit/releases/latest).

| Your computer | File |
|---|---|
| Windows 10 or 11 | `MorphKit-…-Windows-Setup.exe` |
| Mac with an Apple chip (M1 or newer) | `MorphKit-…-Mac-arm64.dmg` |
| Mac with an Intel chip | `MorphKit-…-Mac-x64.dmg` |

Macs need macOS 13 or newer.

The files on the Releases page have no paid signing certificate yet, so your computer will ask before opening them the first time:

- **Windows:** if "Windows protected your PC" appears, choose **More info**, then **Run anyway**. PCs with Smart App Control switched on can block MorphKit completely. Please leave Smart App Control on, and use the Microsoft Store version instead.
- **Mac:** drag MorphKit to Applications and open it once. Then go to **System Settings > Privacy & Security**, scroll down, and choose **Open Anyway**.

Only do this for a copy from this project's own Releases page. `SHA256SUMS.txt` there lists the fingerprint of every file.

## What it does

**Audio cropper:** keep just the part of a sound you want, with optional soft fades.

**Video editor:** trim, crop, remove the sound, or change shape to 16:9, 9:16, 4:5, 5:4 or 1:1 (cropped, with blurred edges, or with black bars).

**Image resizer:** make a picture smaller or larger with a slider, or type an exact width or height. Or enlarge it 2x or 4x with AI (Real-ESRGAN), which sharpens small, blurry and blocky pictures. It runs on your own graphics card or processor, offline.

**Privacy cleaner:** see what a photo or video gives away, such as where it was taken, when, with which phone and by whom, then save a copy without it. The picture and sound aren’t squeezed again, so nothing about them changes. Works on JPG, PNG, WEBP, HEIC, AVIF, MP4 and MOV.

**Video:** MP4 to GIF, MOV to MP4, MP4 to MOV, MKV to MP4, AVI to MP4, WEBM to MP4, MP4 to WEBM, GIF to MP4, MOV to GIF, WEBM to GIF, MP4 to MKV, MP4 to AVI, WMV to MP4, FLV to MP4, MPG to MP4, 3GP to MP4

**Audio:** MP4 to MP3, WAV to MP3, MP3 to WAV, M4A to MP3, FLAC to MP3, OGG to MP3, OPUS to MP3, WMA to MP3, MP4 to WAV, WAV to FLAC, FLAC to WAV, MP3 to M4A, MP3 to OGG

**Image:** PNG to JPG, JPG to PNG, HEIC to JPG, WEBP to PNG, PNG to WEBP, SVG to PNG, PSD to PNG, PNG to ICO, WEBP to JPG, JPG to WEBP, HEIC to PNG, AVIF to JPG, TIFF to JPG, BMP to PNG

**Documents:** JPG to PDF, PDF to JPG, PNG to PDF, HEIC to PDF, PDF to PNG

## Safety

Each file is checked as soon as it is added, before any converter opens it:
1. its contents must match what its name says it is,
2. on Windows, Microsoft Defender scans it. If Defender is switched off (for example because another antivirus is installed), only the first check runs, and the sidebar says so. macOS has no scanner that apps can ask, so on a Mac only the first check runs.

A file that changes after its scan is scanned again before converting. Originals are never changed or replaced.

The editors only preview files that passed the scan. Preview copies stay in MorphKit’s own folder and are removed when it closes.

## Working on it

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm ci
npm run parts
npm start
```

`npm run parts` downloads FFmpeg and the AI (up to about 350 MB) and checks their fingerprints.

- `npm test` runs every converter on sample files.
- `npm run build:win` makes the Windows files, on Windows. `npm run build:mac` makes the Mac one, on a Mac.
- To add a converter, add one line to `src/tools.js`.
- To change the icon, replace `build/icon.svg` and run `npm run icon`.

Every change is built on Windows, an Apple-chip Mac and an Intel Mac by GitHub, which then installs the result and tries it. To make a release, change the version in `package.json` and push a tag such as `v1.5.0`; the files appear in a draft release.

## Licence

MorphKit is [MIT](LICENSE). It comes with FFmpeg (GPLv3) and other open-source software; see [THIRD-PARTY.md](THIRD-PARTY.md).
