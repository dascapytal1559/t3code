import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type AttachmentCreateUploadUrlInput,
  type AttachmentCreateUploadUrlResult,
  type AttachmentDeleteInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { AtomRegistry } from "effect/reactivity";

import type { AtomCommand } from "./runtime.ts";
import { runAttachmentUploadCycle } from "./attachments.ts";

const environmentId = EnvironmentId.make("environment-1");
const registry = {} as AtomRegistry.AtomRegistry;

type CreateUploadUrlCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentCreateUploadUrlInput },
  AttachmentCreateUploadUrlResult,
  never
>;

type RemoveCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentDeleteInput },
  unknown,
  never
>;

function makeCreateUploadUrl(attachmentId: string): CreateUploadUrlCommand {
  return {
    label: "test:create-upload-url",
    run: () =>
      Effect.succeed({
        attachmentId,
        relativeUrl: `/api/attachments/upload/${attachmentId}`,
        expiresAt: 1,
      }),
  };
}

const removeCalls: string[] = [];
const remove: RemoveCommand = {
  label: "test:remove",
  run: (_registry, input) =>
    Effect.sync(() => {
      removeCalls.push(input.input.attachmentId);
    }),
};

const uploadInput: AttachmentCreateUploadUrlInput = {
  type: "file",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 3,
};

describe("runAttachmentUploadCycle", () => {
  it.effect("aborts the transfer and deletes the fresh mint when interrupted", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const transferStarted = Promise.withResolvers<void>();
      let aborted = false;
      const cycle = yield* Effect.forkChild(
        runAttachmentUploadCycle({
          registry,
          createUploadUrl: makeCreateUploadUrl("pending-cancelled"),
          remove,
          environmentId,
          upload: uploadInput,
          resolveUploadUrl: () => "https://environment.test/upload",
          transport: () =>
            Effect.callback<void>(() => {
              transferStarted.resolve();
              return Effect.sync(() => {
                aborted = true;
              });
            }),
        }),
      );
      yield* Effect.promise(() => transferStarted.promise);
      yield* Fiber.interrupt(cycle);

      expect(aborted).toBe(true);
      expect(removeCalls).toEqual(["pending-cancelled"]);
    }),
  );

  it.effect("keeps the minted id on transfer failure so the caller can retry or release", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl: makeCreateUploadUrl("pending-failed"),
        remove,
        environmentId,
        upload: uploadInput,
        resolveUploadUrl: () => "https://environment.test/upload",
        transport: () => Effect.fail({ _tag: "UploadRejected", status: 413 } as const),
      });

      expect(result).toMatchObject({
        status: "failed",
        step: "transfer",
        attachmentId: "pending-failed",
      });
      expect(removeCalls).toEqual([]);
    }),
  );
});

describe("runAttachmentUploadCycle with an original", () => {
  const image = { name: "IMG_0001.jpg", mimeType: "image/jpeg", sizeBytes: 3 } as const;
  const original = { name: "IMG_0001.HEIC", mimeType: "image/heic", sizeBytes: 9 } as const;
  const recordingMint = (refuseOriginal: boolean) => {
    const minted: AttachmentCreateUploadUrlInput[] = [];
    const createUploadUrl: AtomCommand<
      { readonly environmentId: EnvironmentId; readonly input: AttachmentCreateUploadUrlInput },
      AttachmentCreateUploadUrlResult,
      { readonly _tag: "ParseError" }
    > = {
      label: "test:create-upload-url",
      run: (_registry, { input }) => {
        minted.push(input);
        return input.type === "original" && refuseOriginal
          ? Effect.fail({ _tag: "ParseError" } as const)
          : Effect.succeed({
              attachmentId: "pending-photo",
              relativeUrl: `/api/attachments/upload/${input.type ?? "image"}`,
              expiresAt: 1,
            });
      },
    };
    return { minted, createUploadUrl };
  };

  it.effect("sends the original after the image, under the image's pending id", () =>
    Effect.gen(function* () {
      const { minted, createUploadUrl } = recordingMint(false);
      const sent: string[] = [];
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl,
        remove,
        environmentId,
        upload: image,
        resolveUploadUrl: (relativeUrl) => relativeUrl,
        transport: (url) => Effect.sync(() => void sent.push(url)),
        original: { upload: original, transport: (url) => Effect.sync(() => void sent.push(url)) },
      });

      expect(result).toEqual({ status: "uploaded", attachmentId: "pending-photo" });
      expect(minted[1]).toEqual({ ...original, type: "original", originalOf: "pending-photo" });
      expect(sent).toEqual(["/api/attachments/upload/image", "/api/attachments/upload/original"]);
    }),
  );

  it.effect("sends the image alone when the server refuses originals", () =>
    Effect.gen(function* () {
      const { createUploadUrl } = recordingMint(true);
      const sent: string[] = [];
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl,
        remove,
        environmentId,
        upload: image,
        resolveUploadUrl: (relativeUrl) => relativeUrl,
        transport: (url) => Effect.sync(() => void sent.push(url)),
        original: { upload: original, transport: (url) => Effect.sync(() => void sent.push(url)) },
      });

      expect(result).toEqual({ status: "uploaded", attachmentId: "pending-photo" });
      expect(sent).toEqual(["/api/attachments/upload/image"]);
    }),
  );

  it.effect("fails the upload when the original's transfer fails, keeping the image's id", () =>
    Effect.gen(function* () {
      const { createUploadUrl } = recordingMint(false);
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl,
        remove,
        environmentId,
        upload: image,
        resolveUploadUrl: (relativeUrl) => relativeUrl,
        transport: () => Effect.void,
        original: {
          upload: original,
          transport: () => Effect.fail({ _tag: "UploadRejected", status: 500 } as const),
        },
      });

      expect(result).toMatchObject({
        status: "failed",
        step: "transfer",
        attachmentId: "pending-photo",
      });
    }),
  );
});
