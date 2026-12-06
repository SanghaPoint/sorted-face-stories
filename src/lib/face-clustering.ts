import type { FaceRecord, PersonGroup } from "@/lib/photo-types";

const MATCH_THRESHOLD = 0.86;
const MIN_CLEAR_QUALITY = 0.18;

interface Cluster {
  id: string;
  faces: FaceRecord[];
  centroid: number[];
}

function normalizedAverage(faces: FaceRecord[]): number[] {
  const first = faces[0];
  if (!first) return [];
  const total = new Array<number>(first.embedding.length).fill(0);
  for (const face of faces) {
    if (face.embedding.length !== total.length) continue;
    for (let index = 0; index < total.length; index += 1) {
      total[index] = (total[index] ?? 0) + (face.embedding[index] ?? 0);
    }
  }
  const magnitude = Math.sqrt(total.reduce((sum, value) => sum + value * value, 0));
  return magnitude > 0 ? total.map((value) => value / magnitude) : [];
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length === 0 || left.length !== right.length) return -1;
  let dot = 0;
  let leftLength = 0;
  let rightLength = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index] ?? 0;
    const rightValue = right[index] ?? 0;
    dot += leftValue * rightValue;
    leftLength += leftValue * leftValue;
    rightLength += rightValue * rightValue;
  }
  const denominator = Math.sqrt(leftLength * rightLength);
  return denominator === 0 ? -1 : dot / denominator;
}

export function clusterFaces(faces: FaceRecord[], previousGroups: PersonGroup[] = []): {
  groups: PersonGroup[];
  faces: FaceRecord[];
} {
  const clearFaces: FaceRecord[] = [];
  const unclearFaces: FaceRecord[] = [];

  for (const face of faces) {
    if (face.quality < MIN_CLEAR_QUALITY || face.embedding.length === 0) {
      unclearFaces.push(face);
    } else {
      clearFaces.push(face);
    }
  }

  const clusters: Cluster[] = [];
  for (const face of clearFaces) {
    let bestCluster: Cluster | undefined;
    let bestScore = MATCH_THRESHOLD;
    for (const cluster of clusters) {
      const score = cosineSimilarity(face.embedding, cluster.centroid);
      if (score > bestScore) {
        bestScore = score;
        bestCluster = cluster;
      }
    }
    if (bestCluster) {
      bestCluster.faces.push(face);
      bestCluster.centroid = normalizedAverage(bestCluster.faces);
    } else {
      clusters.push({ id: `person-${clusters.length + 1}`, faces: [face], centroid: face.embedding });
    }
  }

  clusters.sort((left, right) => right.faces.length - left.faces.length);
  const groupedFaces: FaceRecord[] = [];
  const claimedPreviousGroups = new Set<string>();
  const groups: PersonGroup[] = clusters.map((cluster, index) => {
    const faceIds = new Set(cluster.faces.map((face) => face.id));
    const previousGroup = previousGroups
      .filter((group) => group.named && !claimedPreviousGroups.has(group.id))
      .map((group) => ({
        group,
        overlap: group.faceIds.filter((faceId) => faceIds.has(faceId)).length,
      }))
      .sort((left, right) => right.overlap - left.overlap)[0];
    const preservedGroup = previousGroup && previousGroup.overlap > 0 ? previousGroup.group : undefined;
    if (preservedGroup) claimedPreviousGroups.add(preservedGroup.id);
    const id = preservedGroup?.id ?? `person-${index + 1}`;
    for (const face of cluster.faces) {
      face.groupId = id;
      groupedFaces.push(face);
    }
    return {
      id,
      name: preservedGroup?.name ?? `Person ${index + 1}`,
      faceIds: cluster.faces.map((face) => face.id),
      ...(cluster.faces[0]?.thumbnailPath && { thumbnailPath: cluster.faces[0].thumbnailPath }),
      named: preservedGroup !== undefined,
      ...(preservedGroup?.familyName && { familyName: preservedGroup.familyName }),
    } satisfies PersonGroup;
  });

  if (unclearFaces.length > 0) {
    for (const face of unclearFaces) {
      face.groupId = "unclear";
      groupedFaces.push(face);
    }
    groups.push({
      id: "unclear",
      name: "Unclear",
      faceIds: unclearFaces.map((face) => face.id),
      ...(unclearFaces[0]?.thumbnailPath && { thumbnailPath: unclearFaces[0].thumbnailPath }),
      named: false,
      unclear: true,
    });
  }

  return { groups, faces: groupedFaces };
}