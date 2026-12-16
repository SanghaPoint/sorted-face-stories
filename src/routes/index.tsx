import { createFileRoute } from "@tanstack/react-router";
import {
  Aperture,
  ArrowDownToLine,
  ArrowLeftRight,
  Check,
  CircleAlert,
  Clock3,
  FolderOpen,
  HardDrive,
  Images,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  ScanFace,
  UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clusterFaces } from "@/lib/face-clustering";
import { collectPhotoFiles } from "@/lib/photo-files";
import { isValidFamilyFolderName, planFamilyMoves } from "@/lib/photo-move-planner";
import { applyMoveBatch, readMoveHistory, undoLastApply, type MoveBatch } from "@/lib/photo-moves";
import { OfflineFaceScanner } from "@/lib/face-scanner";
import type { DirectoryListing, DirectoryListingProgress, EventCatalog, FaceRecord, PersonGroup, PhotoDirectoryHandle, PhotoRecord } from "@/lib/photo-types";
import {
  getFaceThumbnail,
  getRememberedEventRoot,
  loadCatalog,
  rememberEventRoot,
  removePhotoRecord,
  saveCatalog,
  savePhotoRecord,
} from "@/lib/sorted-storage";
import { estimateRemainingSeconds, updateScanPause, type ScanSessionTiming } from "@/lib/scan-progress";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Sorted — Offline Event Photo Organizer" },
      { name: "description", content: "Import, scan, and review event photos privately on your Windows computer." },
      { property: "og:title", content: "Sorted — Offline Event Photo Organizer" },
      { property: "og:description", content: "Import, scan, and review event photos privately on your Windows computer." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SortedHome,
});

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: "readwrite" }) => Promise<PhotoDirectoryHandle>;
};

function SortedHome() {
  const [root, setRoot] = useState<PhotoDirectoryHandle>();
  const [listing, setListing] = useState<DirectoryListing>();
  const [catalog, setCatalog] = useState<EventCatalog>();
  const [moveHistory, setMoveHistory] = useState<MoveBatch[]>([]);
  const [hasFolderPermission, setHasFolderPermission] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [working, setWorking] = useState(false);
  const [scanSession, setScanSession] = useState<ScanSessionTiming>();
  const [listingProgress, setListingProgress] = useState<DirectoryListingProgress>();
  const [currentPhoto, setCurrentPhoto] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [thumbnailUrls, setThumbnailUrls] = useState<Record<string, string>>({});
  const pauseRequested = useRef(false);
  const scannerRef = useRef<OfflineFaceScanner | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const remembered = await getRememberedEventRoot();
        if (!remembered || cancelled) return;
        setRoot(remembered);
        const permission = await remembered.queryPermission?.({ mode: "readwrite" });
        const [loadedCatalog, history] = await Promise.all([
          loadCatalog(remembered),
          readMoveHistory(remembered),
        ]);
        if (cancelled) return;
        if (loadedCatalog) setCatalog(loadedCatalog);
        setMoveHistory(history);
        if (permission === "granted") {
          const found = await collectPhotoFiles(remembered, setListingProgress);
          if (cancelled) return;
          setListingProgress(undefined);
          setListing(found);
          setHasFolderPermission(true);
          setCatalog((current) => {
            const base = current ?? createCatalog(remembered.name, found);
            return {
              ...base,
              rootName: remembered.name,
              totalPhotos: found.files.length,
              folderCount: found.folderCount,
              photosDone: base.photos.length,
              scanComplete: base.photos.length >= found.files.length,
            };
          });
        }
      } catch (reason) {
        if (!cancelled) {
          setListingProgress(undefined);
          setError(errorMessage(reason, "The last event folder could not be reopened."));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!scanning) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [scanning]);

  useEffect(() => {
    if (!catalog || !root) return;
    const timer = window.setTimeout(() => {
      void saveCatalog(catalog, root).catch((reason: unknown) => {
        setError(errorMessage(reason, "The event details could not be saved."));
      });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [catalog, root]);

  const plannedMoves = useMemo(
    () => (catalog ? planFamilyMoves(catalog.photos, catalog.groups) : []),
    [catalog],
  );
  const currentBatch = moveHistory[moveHistory.length - 1];
  const pendingCount = listing ? Math.max(0, listing.files.length - (catalog?.photos.length ?? 0)) : 0;
  const doneCount = listing ? Math.min(listing.files.length, catalog?.photos.length ?? 0) : 0;
  const progressValue = listing?.files.length ? (doneCount / listing.files.length) * 100 : 0;
  const sessionPhotos = scanSession && catalog ? Math.max(0, catalog.photos.length - scanSession.initialCount) : 0;
  const estimatedSeconds = scanSession && catalog
    ? estimateRemainingSeconds(scanSession, catalog.photos.length, pendingCount, now)
    : undefined;
  const remainingLabel = scanning
    ? paused
      ? "Paused"
      : estimatedSeconds === undefined
        ? "Calculating"
        : formatDuration(estimatedSeconds)
    : pendingCount > 0
      ? "Ready"
      : "Complete";
  const unreadablePhotos = useMemo(
    () => (catalog?.photos ?? []).filter((photo) => photo.status === "unreadable"),
    [catalog?.photos],
  );
  const thumbnailKey = (catalog?.groups ?? [])
    .map((group) => `${group.id}:${group.thumbnailPath ?? ""}`)
    .join("|");

  useEffect(() => {
    if (!root || !catalog) {
      setThumbnailUrls({});
      return;
    }
    let cancelled = false;
    const createdUrls: string[] = [];
    const loadThumbnails = async () => {
      const next: Record<string, string> = {};
      await Promise.all(catalog.groups.map(async (group) => {
        const face = catalog.photos
          .flatMap((photo) => photo.faces)
          .find((photoFace) => photoFace.thumbnailPath === group.thumbnailPath);
        if (!face) return;
        try {
          const blob = await getFaceThumbnail(face, root);
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          next[group.id] = url;
        } catch {
          // A missing thumbnail does not prevent the saved group from opening.
        }
      }));
      if (!cancelled) setThumbnailUrls(next);
      else createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
    void loadThumbnails();
    return () => {
      cancelled = true;
      createdUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [root, thumbnailKey]);

  async function openEventFolder() {
    setError("");
    const picker = (window as PickerWindow).showDirectoryPicker;
    if (!picker) {
      setError("Open this workspace in Microsoft Edge or Chrome to choose an event folder.");
      return;
    }
    setWorking(true);
    try {
      const selectedRoot = await picker({ mode: "readwrite" });
      setListingProgress({ filesFound: 0, folderCount: 1, visitedEntries: 0, currentPath: selectedRoot.name });
      const found = await collectPhotoFiles(selectedRoot, setListingProgress);
      const [savedCatalog, history] = await Promise.all([
        loadCatalog(selectedRoot),
        readMoveHistory(selectedRoot),
      ]);
      const nextCatalog = savedCatalog
        ? {
            ...savedCatalog,
            rootName: selectedRoot.name,
            totalPhotos: found.files.length,
            folderCount: found.folderCount,
            photosDone: savedCatalog.photos.length,
            scanComplete: savedCatalog.photos.length >= found.files.length,
          }
        : createCatalog(selectedRoot.name, found);
      await rememberEventRoot(selectedRoot);
      await saveCatalog(nextCatalog, selectedRoot);
      setRoot(selectedRoot);
      setListing(found);
      setCatalog(nextCatalog);
      setMoveHistory(history);
      setHasFolderPermission(true);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError(errorMessage(reason, "The event folder could not be opened."));
    } finally {
      setWorking(false);
      setListingProgress(undefined);
    }
  }

  async function scanEvent() {
    if (!root || !listing || !catalog || scanning) return;
    const alreadyScanned = new Set(catalog.photos.map((photo) => photo.path));
    const pendingFiles = listing.files.filter((photo) => !alreadyScanned.has(photo.path));
    if (pendingFiles.length === 0) return;

    setError("");
    setScanning(true);
    setPaused(false);
    pauseRequested.current = false;
    setScanSession({ startedAt: Date.now(), initialCount: catalog.photos.length, pausedMs: 0 });
    setCurrentPhoto("");
    try {
      if (!scannerRef.current) scannerRef.current = new OfflineFaceScanner();
      if (!scannerRef.current.backend || scannerRef.current.backend === "webgl") {
        await scannerRef.current.initialize();
      }

      let workingPhotos = [...catalog.photos];
      const eventName = catalog.eventName;
      for (let index = 0; index < pendingFiles.length; index += 1) {
        while (pauseRequested.current) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
        }
        const entry = pendingFiles[index];
        if (!entry) continue;
        setCurrentPhoto(entry.name);
        let record: PhotoRecord;
        try {
          const result = await scannerRef.current.scan(entry, root);
          record = result.record;
        } catch (reason) {
          record = {
            path: entry.path,
            name: entry.name,
            size: entry.size,
            lastModified: entry.lastModified,
            dateTaken: new Date(entry.lastModified).toISOString(),
            faces: [],
            status: "unreadable",
            error: errorMessage(reason, "This photo could not be read."),
          };
        }
        workingPhotos = [...workingPhotos, record];
        const nextCatalog = buildCatalog(catalog, listing, workingPhotos, catalog.groups);
        setCatalog(nextCatalog);
        await savePhotoRecord(record, root, eventName);
        if ((index + 1) % 8 === 0 || index === pendingFiles.length - 1) {
          await saveCatalog(nextCatalog, root);
        }
      }

      setCurrentPhoto("Grouping faces");
      const grouped = clusterFaces(
        workingPhotos.flatMap((photo) => photo.faces),
        catalog.groups,
      );
      const facesById = new Map(grouped.faces.map((face) => [face.id, face]));
      workingPhotos = workingPhotos.map((photo) => ({
        ...photo,
        faces: photo.faces.map((face) => {
          const groupedFace = facesById.get(face.id);
          return groupedFace?.groupId ? { ...face, groupId: groupedFace.groupId } : face;
        }),
      }));

      for (const photo of workingPhotos) await savePhotoRecord(photo, root, eventName);
      const finishedCatalog = buildCatalog(catalog, listing, workingPhotos, grouped.groups);
      setCatalog(finishedCatalog);
      await saveCatalog(finishedCatalog, root);
      setCurrentPhoto("");
    } catch (reason) {
      setError(errorMessage(reason, "The scan stopped. Your saved progress is ready to resume."));
    } finally {
      setScanning(false);
      setPaused(false);
      pauseRequested.current = false;
      setScanSession(undefined);
    }
  }

  function togglePause() {
    const nextPaused = !paused;
    pauseRequested.current = nextPaused;
    setScanSession((current) => current ? updateScanPause(current, nextPaused, Date.now()) : current);
    setPaused(nextPaused);
  }

  function updatePerson(groupId: string, field: "name" | "familyName", value: string) {
    setCatalog((current) => {
      if (!current) return current;
      const groups = current.groups.map((group) => {
        if (group.id !== groupId) return group;
        if (field === "name") return { ...group, name: value, named: true };
        const updated: PersonGroup = { ...group };
        if (value.trim()) updated.familyName = value;
        else delete updated.familyName;
        return updated;
      });
      return { ...current, groups };
    });
  }

  async function applyMoves() {
    if (!root || !listing || !catalog || plannedMoves.length === 0 || working || scanning) return;
    setWorking(true);
    setError("");
    try {
      const result = await applyMoveBatch(root, plannedMoves, moveHistory);
      const updatedCatalog = await remapCatalogPaths(catalog, root, result.batch.moves, false);
      const updatedListing = await collectPhotoFiles(root);
      setCatalog(updatedCatalog);
      setListing(updatedListing);
      setMoveHistory(result.history);
    } catch (reason) {
      setError(errorMessage(reason, "The photos could not all be moved. Check the event folder and try again."));
      try {
        setListing(await collectPhotoFiles(root));
        const refreshed = await loadCatalog(root);
        if (refreshed) setCatalog(refreshed);
        setMoveHistory(await readMoveHistory(root));
      } catch {
        // Keep the original error visible if refreshing the event folder also fails.
      }
    } finally {
      setWorking(false);
    }
  }

  async function undoApply() {
    if (!root || !catalog || !currentBatch || currentBatch.undoneAt || working || scanning) return;
    setWorking(true);
    setError("");
    try {
      const result = await undoLastApply(root, moveHistory);
      const updatedCatalog = await remapCatalogPaths(catalog, root, result.batch.moves, true);
      const updatedListing = await collectPhotoFiles(root);
      setCatalog(updatedCatalog);
      setListing(updatedListing);
      setMoveHistory(result.history);
    } catch (reason) {
      setError(errorMessage(reason, "The last Apply could not be undone. Check that the original folders are available."));
      try {
        setListing(await collectPhotoFiles(root));
        setMoveHistory(await readMoveHistory(root));
      } catch {
        // Keep the original error visible.
      }
    } finally {
      setWorking(false);
    }
  }

  const totalBytes = listing?.files.reduce((total, file) => total + file.size, 0) ?? 0;
  const groups = catalog?.groups ?? [];

  return (
    <div className="min-h-screen bg-background text-foreground md:flex">
      <aside className="hidden min-h-screen w-64 shrink-0 flex-col bg-sidebar px-5 py-6 text-sidebar-foreground md:flex">
        <div className="flex items-center gap-3 border-b border-sidebar-border pb-6">
          <div className="flex size-10 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground">
            <Aperture aria-hidden="true" className="size-5" />
          </div>
          <div>
            <p className="text-lg font-semibold">Sorted</p>
            <p className="text-xs text-sidebar-foreground/65">EVENT PHOTO WORKSPACE</p>
          </div>
        </div>
        <div className="mt-8">
          <p className="px-2 text-xs font-medium uppercase text-sidebar-foreground/55">Workflow</p>
          <ol className="mt-3 space-y-1">
            <WorkflowStep number="01" title="Import & scan" active complete={Boolean(catalog?.photos.length)} />
            <WorkflowStep number="02" title="Review people" active={Boolean(groups.length)} />
            <WorkflowStep number="03" title="Apply moves" active={Boolean(currentBatch && !currentBatch.undoneAt)} />
          </ol>
        </div>
        <div className="mt-auto border-t border-sidebar-border pt-5">
          <div className="flex items-center gap-2 text-sm">
            <span className="size-2 rounded-full bg-sidebar-primary" />
            Local workspace
          </div>
          <p className="mt-2 truncate pl-4 text-xs text-sidebar-foreground/60">
            {root?.name ?? "No event folder open"}
          </p>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <header className="border-b bg-card">
          <div className="mx-auto flex max-w-screen-2xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
            <div className="flex items-center gap-3 md:hidden">
              <Aperture className="size-6 text-primary" aria-hidden="true" />
              <span className="font-semibold">Sorted</span>
            </div>
            <div className="hidden md:block">
              <p className="text-xs font-medium uppercase text-muted-foreground">Event workspace</p>
              <h1 className="mt-1 text-xl font-semibold">{root?.name ?? "Open an event folder"}</h1>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex">
                <HardDrive className="size-4" aria-hidden="true" />
                On this device
              </span>
              <Button onClick={openEventFolder} disabled={working || scanning}>
                {working ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <FolderOpen aria-hidden="true" />}
                {root ? "Change event folder" : "Open event folder"}
              </Button>
            </div>
          </div>
          <div className="mx-auto flex max-w-screen-2xl items-center gap-2 px-5 pb-4 text-xs text-muted-foreground sm:px-8 md:hidden">
            <span className="size-2 rounded-full bg-primary" />
            {root?.name ?? "No event folder open"}
          </div>
        </header>

      {listingProgress && (
        <div role="status" aria-live="polite" className="flex items-start gap-3 border-b bg-primary/5 px-5 py-3 text-sm sm:px-8">
          <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
          <div>
            <p className="font-medium">Finding photos in your event folder</p>
            <p className="text-muted-foreground">
              {listingProgress.filesFound.toLocaleString()} photos found in {listingProgress.folderCount.toLocaleString()} folders
              <span className="hidden sm:inline"> · Checking {listingProgress.currentPath}</span>
            </p>
          </div>
        </div>
      )}

        <div className="mx-auto max-w-screen-2xl px-5 py-7 sm:px-8">
          {error && (
            <div role="alert" className="mb-6 flex items-start gap-3 border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {!root && !catalog ? (
            <section className="flex min-h-[65vh] flex-col items-center justify-center text-center">
              <div className="flex size-16 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Images className="size-8" aria-hidden="true" />
              </div>
              <h2 className="mt-6 text-2xl font-semibold">Open your event folder</h2>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                Choose the folder that contains the original photos. Sorted will scan its subfolders in place.
              </p>
              <Button className="mt-6" onClick={openEventFolder} disabled={working} size="lg">
                <FolderOpen aria-hidden="true" />
                Choose folder
              </Button>
              <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
                <HardDrive className="size-3.5" aria-hidden="true" />
                Photos stay on this device
              </p>
            </section>
          ) : !root || !hasFolderPermission || !listing ? (
            <section className="flex min-h-[55vh] flex-col items-center justify-center text-center">
              <FolderOpen className="size-10 text-primary" aria-hidden="true" />
              <h2 className="mt-5 text-xl font-semibold">Reconnect to {root?.name ?? "your event folder"}</h2>
              <p className="mt-2 max-w-md text-sm text-muted-foreground">
                Reopen the folder to continue with its saved scan and review.
              </p>
              <Button className="mt-5" onClick={openEventFolder} disabled={working}>
                <FolderOpen aria-hidden="true" />
                Reopen folder
              </Button>
            </section>
          ) : (
            <>
              <section className="flex flex-wrap items-end justify-between gap-5">
                <div>
                  <p className="text-xs font-medium uppercase text-muted-foreground">Event folder</p>
                  <h1 className="mt-1 break-words text-2xl font-semibold">{root.name}</h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {listing.files.length.toLocaleString()} photos in {listing.folderCount.toLocaleString()} folders
                    <span aria-hidden="true"> · </span>{formatBytes(totalBytes)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {scanning ? (
                    <Button onClick={togglePause} variant="outline">
                      {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                      {paused ? "Resume scan" : "Pause scan"}
                    </Button>
                  ) : (
                    <Button onClick={scanEvent} disabled={working || pendingCount === 0}>
                      <ScanFace aria-hidden="true" />
                      {catalog?.photos.length ? "Resume scan" : "Start scan"}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={undoApply}
                    disabled={working || scanning || !currentBatch || Boolean(currentBatch.undoneAt)}
                    title="Undo last Apply"
                  >
                    <RotateCcw aria-hidden="true" />
                    Undo last Apply
                  </Button>
                </div>
              </section>

              <section className="mt-7 border-y bg-card/60">
                <div className="grid grid-cols-2 divide-x md:grid-cols-4">
                  <Stat label="Photos found" value={String(listing.files.length)} icon={<Images aria-hidden="true" />} />
                  <Stat label="Photos scanned" value={String(doneCount)} icon={<Check aria-hidden="true" />} />
                  <Stat label="Faces found" value={String(catalog?.facesFound ?? 0)} icon={<ScanFace aria-hidden="true" />} />
                  <Stat label="People groups" value={String(groups.filter((group) => !group.unclear).length)} icon={<UsersRound aria-hidden="true" />} />
                </div>
                <div className="border-t px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div className="flex min-w-0 items-center gap-2">
                      {scanning ? <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden="true" /> : <Check className="size-4 text-primary" aria-hidden="true" />}
                      <span className="truncate font-medium">{scanning ? currentPhoto || "Preparing scan" : pendingCount ? "Ready to scan" : "Scan complete"}</span>
                    </div>
                    <span className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
                      <Clock3 className="size-4" aria-hidden="true" />
                      {remainingLabel}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{doneCount.toLocaleString()} of {listing.files.length.toLocaleString()} photos</span>
                    <span>{Math.round(progressValue)}%</span>
                  </div>
                  <progress
                    className="mt-2 h-1.5 w-full accent-primary"
                    value={progressValue}
                    max={100}
                    aria-label="Scan progress"
                    aria-valuetext={`${doneCount} of ${listing.files.length} photos scanned`}
                  />
                </div>
              </section>

              <section className="mt-9">
                <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-4">
                  <div>
                    <p className="text-xs font-medium uppercase text-muted-foreground">Review before moving</p>
                    <h2 className="mt-1 text-xl font-semibold">People & family folders</h2>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <UsersRound className="size-4" aria-hidden="true" />
                    {groups.length} groups
                  </div>
                </div>

                {groups.length === 0 ? (
                  <div className="flex min-h-44 flex-col items-center justify-center text-center">
                    <ScanFace className="size-8 text-muted-foreground" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium">People groups will appear here</p>
                    <p className="mt-1 text-sm text-muted-foreground">Start a scan to review the detected faces.</p>
                  </div>
                ) : (
                  <div className="grid gap-3 py-5 sm:grid-cols-2 xl:grid-cols-3">
                    {groups.map((group, index) => (
                      <PersonGroupRow
                        key={group.id}
                        group={group}
                        index={index}
                        thumbnail={thumbnailUrls[group.id]}
                        onChange={(field, value) => updatePerson(group.id, field, value)}
                      />
                    ))}
                  </div>
                )}
              </section>

              <section className="mt-3 border-t py-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-semibold">Move reviewed photos</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {plannedMoves.length} photos ready <span aria-hidden="true">·</span> photos with unclear or multiple families stay in place
                    </p>
                  </div>
                  <Button onClick={applyMoves} disabled={working || scanning || plannedMoves.length === 0}>
                    {working ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <ArrowDownToLine aria-hidden="true" />}
                    Apply {plannedMoves.length} moves
                  </Button>
                </div>
                {currentBatch && (
                  <div className="mt-4 flex items-start gap-3 border-l-2 border-primary pl-4 text-sm">
                    <ArrowLeftRight className="mt-0.5 size-4 text-primary" aria-hidden="true" />
                    <div>
                      <p className="font-medium">Last Apply: {currentBatch.moves.length} photos</p>
                      <p className="mt-1 text-muted-foreground">
                        {currentBatch.undoneAt ? "Undone" : `Applied ${new Date(currentBatch.appliedAt).toLocaleString()}`}
                      </p>
                    </div>
                  </div>
                )}
              </section>

              {unreadablePhotos.length > 0 && (
                <section className="mt-5 border-t pt-5">
                  <div className="flex items-center gap-2">
                    <CircleAlert className="size-4 text-muted-foreground" aria-hidden="true" />
                    <h2 className="font-semibold">Unreadable photos</h2>
                    <span className="text-sm text-muted-foreground">{unreadablePhotos.length}</span>
                  </div>
                  <ul className="mt-3 divide-y text-sm">
                    {unreadablePhotos.slice(0, 5).map((photo) => (
                      <li key={photo.path} className="flex flex-wrap justify-between gap-2 py-2">
                        <span className="break-all">{photo.path}</span>
                        <span className="text-muted-foreground">{photo.error ?? "Could not open this photo"}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {listing.unreadableFolders.length > 0 && (
                <section className="mt-5 border-t pt-5" aria-labelledby="unreadable-folders-title">
                  <div className="flex items-center gap-2">
                    <CircleAlert className="size-4 text-muted-foreground" aria-hidden="true" />
                    <h2 id="unreadable-folders-title" className="font-semibold">Folders that could not be read</h2>
                    <span className="text-sm text-muted-foreground">{listing.unreadableFolders.length}</span>
                  </div>
                  <ul className="mt-3 divide-y text-sm">
                    {listing.unreadableFolders.slice(0, 5).map((path) => (
                      <li key={path} className="break-all py-2">{path}</li>
                    ))}
                  </ul>
                  {listing.unreadableFolders.length > 5 && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      And {listing.unreadableFolders.length - 5} more folders.
                    </p>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function WorkflowStep({ number, title, active, complete = false }: { number: string; title: string; active?: boolean; complete?: boolean }) {
  return (
    <li className={`flex items-center gap-3 rounded-md px-2 py-2.5 text-sm ${active ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/65"}`}>
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-sidebar-border text-xs">
        {complete ? <Check className="size-3.5" aria-hidden="true" /> : number}
      </span>
      <span className="min-w-0 flex-1">{title}</span>
      {active && <span className="size-1.5 rounded-full bg-sidebar-primary" />}
    </li>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-4 sm:px-6">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function PersonGroupRow({
  group,
  index,
  thumbnail,
  onChange,
}: {
  group: PersonGroup;
  index: number;
  thumbnail: string | undefined;
  onChange: (field: "name" | "familyName", value: string) => void;
}) {
  const folderNameValid = !group.familyName || isValidFamilyFolderName(group.familyName);
  return (
    <article className="flex min-w-0 gap-4 border bg-card p-4">
      <div className="size-20 shrink-0 overflow-hidden rounded-md bg-muted">
        {thumbnail ? (
          <img src={thumbnail} alt={`${group.name} face`} className="size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center text-muted-foreground">
            <UsersRound className="size-7" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-xs font-medium uppercase text-muted-foreground">
            {group.unclear ? "Needs review" : `Person ${String(index + 1).padStart(2, "0")}`}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{group.faceIds.length} faces</span>
        </div>
        <Input
          aria-label={group.unclear ? "Unclear group name" : `Name for person ${index + 1}`}
          value={group.name}
          disabled={Boolean(group.unclear)}
          onChange={(event) => onChange("name", event.currentTarget.value)}
          className="h-9"
        />
        <Input
          aria-label={`Family folder for ${group.name}`}
          value={group.familyName ?? ""}
          disabled={Boolean(group.unclear)}
          onChange={(event) => onChange("familyName", event.currentTarget.value)}
          placeholder="Family folder"
          className="mt-2 h-9"
        />
        {!folderNameValid && <p className="mt-1 text-xs text-destructive">Choose a valid Windows folder name.</p>}
      </div>
    </article>
  );
}

function createCatalog(rootName: string, listing: DirectoryListing): EventCatalog {
  const now = new Date().toISOString();
  return {
    version: 1,
    eventName: rootName,
    rootName,
    folderCount: listing.folderCount,
    totalPhotos: listing.files.length,
    photosDone: 0,
    facesFound: 0,
    createdAt: now,
    updatedAt: now,
    scanComplete: listing.files.length === 0,
    photos: [],
    groups: [],
  };
}

function buildCatalog(
  previous: EventCatalog,
  listing: DirectoryListing,
  photos: PhotoRecord[],
  groups: PersonGroup[],
): EventCatalog {
  return {
    ...previous,
    rootName: listing.rootName,
    folderCount: listing.folderCount,
    totalPhotos: listing.files.length,
    photosDone: photos.length,
    facesFound: photos.reduce((total, photo) => total + photo.faces.length, 0),
    scanComplete: photos.length >= listing.files.length,
    photos,
    groups,
    updatedAt: new Date().toISOString(),
  };
}

async function remapCatalogPaths(
  catalog: EventCatalog,
  root: PhotoDirectoryHandle,
  moves: MoveBatch["moves"],
  undo: boolean,
): Promise<EventCatalog> {
  const pathMap = new Map(
    moves.map((move) => [
      undo ? move.destinationPath : move.sourcePath,
      undo ? move.sourcePath : move.destinationPath,
    ]),
  );
  const updatedPhotos: PhotoRecord[] = [];
  for (const photo of catalog.photos) {
    const newPath = pathMap.get(photo.path);
    if (!newPath) {
      updatedPhotos.push(photo);
      continue;
    }
    const updatedPhoto: PhotoRecord = {
      ...photo,
      path: newPath,
      faces: photo.faces.map((face: FaceRecord) => ({ ...face, photoPath: newPath })),
    };
    await savePhotoRecord(updatedPhoto, root, catalog.rootName);
    await removePhotoRecord(photo.path, root, catalog.rootName);
    updatedPhotos.push(updatedPhoto);
  }
  const updatedCatalog: EventCatalog = {
    ...catalog,
    photos: updatedPhotos,
    photosDone: updatedPhotos.length,
    facesFound: updatedPhotos.reduce((total, photo) => total + photo.faces.length, 0),
    updatedAt: new Date().toISOString(),
  };
  await saveCatalog(updatedCatalog, root);
  return updatedCatalog;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex] ?? "KB"}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 1) return "Under a minute";
  const wholeSeconds = Math.ceil(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m remaining`;
  if (minutes > 0) return `${minutes}m remaining`;
  return `${wholeSeconds}s remaining`;
}

function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}