import * as AssetSigner from "./AssetSigner.ts";
import * as DocumentText from "../provider/DocumentText.ts";
// oxlint-disable effecttsgo/node-builtin-import -- mocks node:fs/promises statfs and inspects the files an upload leaves on disk synchronously
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ChatAttachmentId, PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import { vi } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { resolveAttachmentOriginalPath } from "../attachmentStore.ts";
import {
  claimPendingAttachments,
  releaseClaimedAttachments,
} from "../orchestration-v2/AttachmentClaims.ts";
import {
  ATTACHMENT_UPLOAD_ROUTE_PREFIX,
  deletePendingAttachment,
  issueAttachmentUploadUrl,
  storeAttachmentUpload,
  validateAttachmentUploadToken,
} from "./AttachmentUpload.ts";

// A plain object in place of the module namespace, so a test can set the free disk space.
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof NodeFSP>()),
}));

const layerTest = AssetSigner.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-attachment-upload-" })),
  Layer.provideMerge(
    DocumentText.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

const uploadInput = {
  name: "screenshot.png",
  mimeType: "image/png",
  sizeBytes: 6,
} as const;

describe("AttachmentUpload", () => {
  it.effect.each([false, true])(
    "persists and replays immutable uploads (hard links unsupported: %s)",
    (unsupported) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const store = (claims: Parameters<typeof storeAttachmentUpload>[0], bytes: Uint8Array) =>
          storeAttachmentUpload(claims, bytes).pipe(
            Effect.provideService(
              FileSystem.FileSystem,
              unsupported
                ? {
                    ...fileSystem,
                    link: () =>
                      Effect.fail(
                        PlatformError.systemError({
                          _tag: "Unknown",
                          module: "FileSystem",
                          method: "link",
                        }),
                      ),
                  }
                : fileSystem,
            ),
          );
        const bytes = new TextEncoder().encode(
          JSON.stringify({
            cells: [{ cell_type: "markdown", source: ["# Cargo\n", "Violet crates: 19"] }],
          }),
        );
        const issued = yield* issueAttachmentUploadUrl({
          type: "file",
          name: "cargo.ipynb",
          mimeType: "application/x-ipynb+json",
          sizeBytes: bytes.length,
        });
        const claims = yield* validateAttachmentUploadToken(
          issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length),
        );
        if (!claims) throw new Error("Expected upload claims");
        expect(yield* store(claims, bytes)).toEqual({ ok: true });
        expect(yield* store(claims, bytes)).toEqual({ ok: true });
        const path = NodePath.join(config.attachmentsDir, `${issued.attachmentId}.ipynb`);
        expect(NodeFS.readFileSync(`${path}.txt`, "utf8")).toContain("Violet crates: 19");
        const replacement = new TextEncoder().encode(
          new TextDecoder().decode(bytes).replace("Violet crates: 19", "Violet crates: 28"),
        );
        expect(yield* store(claims, replacement)).toMatchObject({
          ok: false,
          status: 409,
        });
        expect(NodeFS.readFileSync(path)).toEqual(Buffer.from(bytes));
        expect(NodeFS.readFileSync(`${path}.txt`, "utf8")).toContain("Violet crates: 19");
        const claimed = yield* claimPendingAttachments({
          threadId: "document-thread",
          attachments: [
            {
              type: "file",
              id: ChatAttachmentId.make(issued.attachmentId),
              name: claims.name,
              mimeType: claims.mimeType,
              sizeBytes: bytes.length,
            },
          ],
        });
        expect(claimed.claimedPaths).toHaveLength(2);
        expect(NodeFS.readFileSync(claimed.claimedPaths[1]!, "utf8")).toContain(
          "Violet crates: 19",
        );
        yield* deletePendingAttachment(issued.attachmentId);
        expect(NodeFS.existsSync(path)).toBe(false);
        expect(NodeFS.existsSync(`${path}.txt`)).toBe(false);
        expect(NodeFS.existsSync(claimed.claimedPaths[1]!)).toBe(true);
        yield* releaseClaimedAttachments(claimed.claimedPaths);
        expect(NodeFS.existsSync(claimed.claimedPaths[1]!)).toBe(false);
      }).pipe(Effect.provide(layerTest)),
  );
  it.effect("keeps an image's original beside it from upload through claim and release", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const upload = (input: Parameters<typeof issueAttachmentUploadUrl>[0], bytes: Uint8Array) =>
        Effect.gen(function* () {
          const issued = yield* issueAttachmentUploadUrl(input);
          const claims = yield* validateAttachmentUploadToken(
            issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length),
          );
          if (!claims) throw new Error("Expected upload claims");
          expect(yield* storeAttachmentUpload(claims, bytes)).toEqual({ ok: true });
          return issued.attachmentId;
        });
      const originalBytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2, 1]);
      const original = (originalOf: string) => ({
        type: "original" as const,
        originalOf: ChatAttachmentId.make(originalOf),
        name: "IMG_0001.HEIC",
        mimeType: "image/heic",
        sizeBytes: originalBytes.length,
      });

      const unsent = ChatAttachmentId.make("pending-00000000-0000-4000-8000-000000000001");
      const refused = yield* Effect.flip(issueAttachmentUploadUrl(original(unsent)));
      expect(refused._tag).toBe("AttachmentOriginalTargetError");

      const id = yield* upload(
        { name: "IMG_0001.jpg", mimeType: "image/jpeg", sizeBytes: 3 },
        new Uint8Array([1, 2, 3]),
      );
      expect(yield* upload(original(id), originalBytes)).toBe(id);
      const pendingOriginal = NodePath.join(config.attachmentsDir, `${id}.original.heic`);
      expect(NodeFS.readFileSync(pendingOriginal)).toEqual(Buffer.from(originalBytes));
      expect(NodeFS.existsSync(`${pendingOriginal}.txt`)).toBe(false);

      const claimed = yield* claimPendingAttachments({
        threadId: "dinner-thread",
        attachments: [
          {
            type: "image",
            id: ChatAttachmentId.make(id),
            name: "IMG_0001.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 3,
          },
        ],
      });
      const [attachment] = claimed.attachments;
      const claimedOriginal = resolveAttachmentOriginalPath({
        attachmentsDir: config.attachmentsDir,
        attachment: attachment!,
      });
      expect(claimedOriginal).toBe(
        NodePath.join(config.attachmentsDir, `${attachment!.id}.original.heic`),
      );
      expect(NodeFS.readFileSync(claimedOriginal!)).toEqual(Buffer.from(originalBytes));
      expect(claimed.claimedPaths).toContain(claimedOriginal);

      yield* deletePendingAttachment(id);
      expect(NodeFS.existsSync(pendingOriginal)).toBe(false);
      expect(NodeFS.existsSync(claimedOriginal!)).toBe(true);
      yield* releaseClaimedAttachments(claimed.claimedPaths);
      expect(NodeFS.existsSync(claimedOriginal!)).toBe(false);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("rejects tampered and malformed upload tokens", () =>
    Effect.gen(function* () {
      const issued = yield* issueAttachmentUploadUrl(uploadInput);
      const token = issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length);
      const [payload, signature] = token.split(".");

      expect(yield* validateAttachmentUploadToken(`${payload}x.${signature}`)).toBeNull();
      expect(yield* validateAttachmentUploadToken(`${token}.extra`)).toBeNull();
      expect(yield* validateAttachmentUploadToken("garbage")).toBeNull();
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("stores the expected bytes without leaving temporary files", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const issued = yield* issueAttachmentUploadUrl(uploadInput);
      const token = issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length);
      const claims = yield* validateAttachmentUploadToken(token);
      if (!claims) {
        throw new Error("Expected valid upload claims.");
      }

      expect(yield* storeAttachmentUpload(claims, new Uint8Array([1, 2, 3]))).toMatchObject({
        ok: false,
        status: 400,
      });
      expect(yield* storeAttachmentUpload(claims, new Uint8Array(6))).toEqual({ ok: true });
      expect(
        NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${issued.attachmentId}.png`)),
      ).toBe(true);
      expect(
        NodeFS.readdirSync(config.attachmentsDir).filter((entry) => entry.endsWith(".part")),
      ).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("streams generic files to a path with their original extension", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const issued = yield* issueAttachmentUploadUrl({
        type: "file",
        name: "report.PDF",
        mimeType: "application/pdf",
        sizeBytes: 6,
      });
      const token = issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length);
      const claims = yield* validateAttachmentUploadToken(token);
      if (!claims) {
        throw new Error("Expected valid upload claims.");
      }

      expect(
        yield* storeAttachmentUpload(
          claims,
          Stream.make(new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])),
        ),
      ).toEqual({ ok: true });
      expect(issued.attachmentId).toMatch(/-pdf$/);
      expect(
        NodeFS.readFileSync(NodePath.join(config.attachmentsDir, `${issued.attachmentId}.pdf`)),
      ).toEqual(Buffer.from([1, 2, 3, 4, 5, 6]));

      yield* deletePendingAttachment(issued.attachmentId);
      expect(NodeFS.readdirSync(config.attachmentsDir)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("removes partial streamed uploads that exceed their signed size", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const issued = yield* issueAttachmentUploadUrl(uploadInput);
      const token = issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length);
      const claims = yield* validateAttachmentUploadToken(token);
      if (!claims) {
        throw new Error("Expected valid upload claims.");
      }

      expect(yield* storeAttachmentUpload(claims, Stream.make(new Uint8Array(7)))).toMatchObject({
        ok: false,
        status: 400,
      });
      expect(NodeFS.readdirSync(config.attachmentsDir)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("deletes pending uploads without deleting thread-owned copies", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const uuid = "00000000-0000-4000-8000-0000000000dd";
      const pendingPath = NodePath.join(config.attachmentsDir, `pending-${uuid}.png`);
      const claimedPath = NodePath.join(config.attachmentsDir, `thread-1-${uuid}.png`);
      NodeFS.writeFileSync(pendingPath, Buffer.from("pixels"));
      NodeFS.writeFileSync(claimedPath, Buffer.from("pixels"));

      yield* deletePendingAttachment(`pending-${uuid}`);
      yield* deletePendingAttachment(`pending-${uuid}`);
      yield* deletePendingAttachment(`thread-1-${uuid}`);

      expect(NodeFS.existsSync(pendingPath)).toBe(false);
      expect(NodeFS.existsSync(claimedPath)).toBe(true);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("counts large uploads in progress against the free disk space", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const sizeBytes = PROVIDER_SEND_TURN_MAX_FILE_BYTES + 1;
      const largeClaims = Effect.fn(function* (name: string) {
        const issued = yield* issueAttachmentUploadUrl({
          type: "file",
          name,
          mimeType: "video/mp4",
          sizeBytes,
        });
        const claims = yield* validateAttachmentUploadToken(
          issued.relativeUrl.slice(`${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/`.length),
        );
        if (!claims) {
          throw new Error("Expected valid upload claims.");
        }
        return claims;
      });
      const disk = yield* Effect.promise(() => NodeFSP.statfs(config.attachmentsDir));
      // One byte short of two uploads: each needs its size twice, on top of the 1 GiB reserve.
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi
            .spyOn(NodeFSP, "statfs")
            .mockResolvedValue({ ...disk, bavail: sizeBytes * 4 + 1024 ** 3 - 1, bsize: 1 }),
        ),
        (statfs) => Effect.sync(() => statfs.mockRestore()),
      );

      // The first upload keeps its whole claim while its bytes arrive.
      const reading = yield* Deferred.make<void>();
      const first = yield* storeAttachmentUpload(
        yield* largeClaims("first.mp4"),
        Stream.make(new Uint8Array(1)).pipe(
          Stream.concat(
            Stream.fromEffect(Deferred.succeed(reading, undefined)).pipe(
              Stream.flatMap(() => Stream.never),
            ),
          ),
        ),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(reading);

      const second = yield* largeClaims("second.mp4");
      expect(
        yield* storeAttachmentUpload(second, Stream.die("A refused upload must not be read.")),
      ).toMatchObject({ ok: false, status: 507 });

      // An interrupted upload gives its room back, so the next one is read.
      yield* Fiber.interrupt(first);
      expect(yield* storeAttachmentUpload(second, Stream.make(new Uint8Array(1)))).toMatchObject({
        ok: false,
        status: 400,
      });
      expect(NodeFS.readdirSync(config.attachmentsDir)).toEqual([]);
    }).pipe(Effect.provide(layerTest)),
  );
});
