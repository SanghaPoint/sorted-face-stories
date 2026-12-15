# Sorted

Sorted is an offline-first event photo organizer for reviewing large collections on your own computer. It scans an event folder, groups similar faces for review, and can move approved single-family photos into family folders without renaming them.

**Project status:** Phase 1 (local import, face scanning, group review, and reviewed file moves) is implemented. See [what is not included yet](#current-scope) before relying on future workflow ideas.

## What it does

- Opens an event folder and finds supported image files in its subfolders.
- Scans photos in the browser with locally bundled face-analysis models, preferring WebGL and falling back to the processor when needed.
- Saves face previews, face fingerprints, and available capture-date and camera details for local review.
- Groups likely matching faces, puts low-quality or unmatched faces in an Unclear group, and lets you name people and enter family-folder names.
- Shows scan progress, supports pausing and resuming, continues past unreadable files, and saves progress so a later visit can resume.
- Previews eligible moves. Only after you choose **Apply** are single-family photos moved into family folders; photos assigned to multiple or unclear families stay where they are. The move history supports **Undo last Apply**.

### Current scope

This release focuses on importing and scanning, cautious face grouping, and reviewed family-folder moves. Selecting album photos, sharing through the Windows share panel, and suggestions that match newly added photos to previously named people are not included yet.

## Privacy and offline use

- Photo discovery and face analysis run in your browser on the selected event folder. The application source does not send original photos, face fingerprints, or scan records to an app server.
- Event metadata, groups, face previews, and move history are saved in the dot-prefixed `.Sorted` folder inside the event folder. IndexedDB is used as a rebuildable browser cache.
- Scanning reads the originals in place and does not copy or alter them. Applying a reviewed move changes the file's folder, while preserving its original filename.
- No account or cloud database is required for the photo workflow. For offline use, run Sorted locally; the repository includes the face models. The first dependency installation may need an internet connection if packages are not already cached.

## Supported image files

Folder discovery recognizes JPG/JPEG, PNG, WebP, TIFF, GIF, SVG, BMP, AVIF, HEIC, and HEIF file extensions. Whether a particular image can be decoded depends on browser support and the file itself. Unreadable files are recorded and shown for review rather than stopping the scan.

## Run locally

### Requirements

- Windows desktop is the primary target.
- [Bun](https://bun.sh/) and Git.
- A current version of Microsoft Edge or Google Chrome. Sorted uses the browser's folder-access feature to work directly with local files.

### Setup

1. On the repository's GitHub page, choose **Code → HTTPS** and copy the clone URL.
2. In a terminal, run:

   ```sh
   git clone <repository-url>
   cd <cloned-folder-name>
   bun install
   bun run dev
   ```

   Replace `<repository-url>` and `<cloned-folder-name>` with the values for the public repository.

3. Open the local address printed by Bun in Edge or Chrome.
4. Choose **Open event folder** and grant the browser permission to read and update that folder. Scanning itself does not modify the original photos; file moves happen only after **Apply**.

To run the tests, use `bun run test`. To run the configured lint check, use `bun run lint`.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development checks and privacy rules for issues, pull requests, and test data.

## License

Sorted is distributed under the [MIT License](LICENSE).
