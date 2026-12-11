import type { ConfirmDevice, ConfirmSignature } from "@t3tools/client-runtime/confirm-request";
import { requireOptionalNativeModule } from "expo";

interface ConfirmKeyModule {
  readonly make: () => Promise<
    | { readonly ok: true; readonly key: string; readonly publicKey: string }
    | { readonly ok: false; readonly message: string }
  >;
  readonly sign: (key: string, statement: string, prompt: string) => Promise<ConfirmSignature>;
}

const native = requireOptionalNativeModule<ConfirmKeyModule>("T3ConfirmKey");

/** Fork: this phone's Secure Enclave behind Face ID; null where the build has none. */
export const confirmDevice: ConfirmDevice | null =
  native === null
    ? null
    : {
        name: "iPhone",
        makeKey: async () => {
          const made = await native.make();
          if (!made.ok) throw new Error(made.message);
          return made;
        },
        sign: ({ key, statement, prompt }) => native.sign(key, statement, prompt),
      };
