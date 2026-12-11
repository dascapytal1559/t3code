import {
  confirmArchiveId,
  confirmEnrollmentStore,
  confirmProblemText,
  confirmRequestRow,
  createConfirmCard,
  type ConfirmCard,
  type ConfirmCardState,
  type ConfirmRequestItem,
  type ConfirmStanding,
  type ConfirmStatement,
} from "@t3tools/client-runtime/confirm-request";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  ConfirmRequestAsk,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as SecureStore from "expo-secure-store";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { confirmDevice } from "../../native/confirmKey";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const ENROLLMENTS_KEY = "t3code.confirm-devices.v1";
const enrollmentSlot = {
  get: () => SecureStore.getItemAsync(ENROLLMENTS_KEY),
  // The key opens on this phone alone, so a backup of it is worth nothing elsewhere.
  set: (value: string) =>
    SecureStore.setItemAsync(ENROLLMENTS_KEY, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
};
/** iOS leaves a text taller than a layer blank, and a blank email must not be signed. */
const BODY_LINES_PER_TEXT = 40;

/** Fork: the owner's confirm, in the secret card's place and look. */
export function ConfirmRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ConfirmRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
  readonly iconColor: ColorValue;
}) {
  const m = useMessages();
  const [openedAt] = useState(() => Date.now());
  const row = confirmRequestRow(props.item, props.visibility, openedAt, m);
  if (row === null) return <LiveConfirmCard key={props.item.id} {...props} />;
  return (
    <OutcomeRow
      icon={
        props.visibility !== "local"
          ? "elsewhere"
          : props.item.secretStatus === "saved"
            ? "done"
            : "not-done"
      }
      said={row}
      iconColor={props.iconColor}
    />
  );
}

const OUTCOME_SYMBOLS: Readonly<Record<string, AppSymbolName>> = {
  done: "checkmark",
  "not-done": "minus",
  elsewhere: { ios: "lock", android: "lock" },
};

function OutcomeRow(props: {
  readonly icon: string;
  readonly said: string;
  readonly iconColor: ColorValue;
}) {
  return (
    <View className="mb-3 min-h-9 flex-row items-center gap-2 px-1">
      <SymbolView
        name={OUTCOME_SYMBOLS[props.icon] ?? "info.circle"}
        size={13}
        tintColor={props.iconColor}
        type="monochrome"
      />
      <Text className="flex-1 font-sans text-sm text-foreground-muted">{props.said}</Text>
    </View>
  );
}

function useConfirmCard(environmentId: EnvironmentId, item: ConfirmRequestItem) {
  const askServer = useAtomCommand(serverEnvironment.askConfirmRequest, {
    label: "ask confirm request",
    // The card shows it, and a poll would repeat it.
    reportFailure: false,
    reportDefect: false,
  });
  const [card] = useState<ConfirmCard>(() =>
    createConfirmCard({
      confirmUrl: item.confirmUrl,
      device: confirmDevice,
      store: confirmEnrollmentStore(
        confirmArchiveId(environmentId, item.confirmUrl),
        enrollmentSlot,
      ),
      ask: async (ask: ConfirmRequestAsk) => {
        const result = await askServer({
          environmentId,
          input: { threadId: item.threadId, turnItemId: item.id, ask },
        });
        if (result._tag === "Success") return result.value;
        throw squashAtomCommandFailure(result);
      },
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls the archive while the card is on screen.
  useEffect(() => card.start(), [card]);
  return [card, useSyncExternalStore(card.subscribe, card.getState)] as const;
}

function LiveConfirmCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: ConfirmRequestItem;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const [card, state] = useConfirmCard(props.environmentId, props.item);
  const { standing, problem } = state;
  if (standing.kind === "ended") {
    return <OutcomeRow icon={standing.outcome} said={standing.said} iconColor={props.iconColor} />;
  }
  if (standing.kind === "setup" && state.device.kind === "enrolled" && !state.setUpAgain) {
    return (
      <OutcomeRow
        icon="done"
        said={gt`This iPhone can confirm sending.`}
        iconColor={props.iconColor}
      />
    );
  }
  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      {standing.kind === "waiting" || standing.kind === "confirmed" ? (
        <Statement statement={standing.statement} />
      ) : (
        <Notice standing={standing} />
      )}
      {problem !== null ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-sm text-danger-foreground"
        >
          {confirmProblemText(problem, m)}
        </Text>
      ) : null}
      {standing.kind === "confirmed" ? (
        <Countdown card={card} state={state} secondsLeft={standing.secondsLeft} />
      ) : (
        <Buttons card={card} state={state} />
      )}
    </View>
  );
}

function Notice(props: { readonly standing: ConfirmStanding }): ReactNode {
  const gt = useGT();
  const text = {
    loading: gt`Asking the life archive…`,
    unreachable: gt`Could not reach the life archive. Trying again…`,
    update: gt`Update the app`,
    setup: gt`Confirm sending with this device`,
    waiting: "",
    confirmed: "",
    ended: "",
  }[props.standing.kind];
  return <Text className="font-t3-bold text-base text-foreground">{text}</Text>;
}

function bodyBlocks(body: string): ReadonlyArray<string> {
  const lines = body.split("\n");
  const blocks: Array<string> = [];
  for (let start = 0; start < lines.length; start += BODY_LINES_PER_TEXT) {
    // A text of nothing has no height, and a blank line has one.
    blocks.push(lines.slice(start, start + BODY_LINES_PER_TEXT).join("\n") || " ");
  }
  return blocks;
}

/** Everything that is signed for the owner to read, whole and as plain text. */
function Statement(props: { readonly statement: ConfirmStatement }) {
  const { statement } = props;
  return (
    <>
      <Text className="font-t3-bold text-base text-foreground">{statement.title}</Text>
      <View className="gap-1.5">
        {statement.fields.map((field, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- Two fields may share a name.
          <View key={index} className="flex-row gap-3">
            <Text className="w-[72px] font-sans text-sm leading-5 text-foreground-muted">
              {field.name}
            </Text>
            <Text className="flex-1 font-sans text-sm leading-5 text-foreground" selectable>
              {field.value}
            </Text>
          </View>
        ))}
      </View>
      <View className="border-t border-border pt-3">
        {bodyBlocks(statement.body).map((block, index) => (
          <Text
            // oxlint-disable-next-line react/no-array-index-key -- The blocks are one text's, in order.
            key={index}
            className="font-sans text-base leading-6 text-foreground"
            selectable
          >
            {block}
          </Text>
        ))}
      </View>
    </>
  );
}

function Countdown(props: {
  readonly card: ConfirmCard;
  readonly state: ConfirmCardState;
  readonly secondsLeft: number;
}) {
  const gt = useGT();
  const { secondsLeft } = props;
  return (
    <View className="min-h-[44px] flex-row items-center justify-between gap-3">
      <Text
        accessibilityLiveRegion="polite"
        className="flex-1 font-t3-medium text-base text-foreground"
      >
        {secondsLeft > 0
          ? gt`${plural({ count: secondsLeft }, { one: part`Sending in ${{ count: secondsLeft }} second`, other: part`Sending in ${{ count: secondsLeft }} seconds` })}`
          : gt`Sending…`}
      </Text>
      {secondsLeft > 0 ? (
        <Button
          label={gt({ context: "verb, stops the email from being sent" })`Stop`}
          tone="danger"
          disabled={props.state.busy}
          onPress={() => void props.card.stop()}
        />
      ) : null}
    </View>
  );
}

function Buttons(props: { readonly card: ConfirmCard; readonly state: ConfirmCardState }) {
  const gt = useGT();
  const { card, state } = props;
  const { standing, device, busy } = state;
  const waiting = standing.kind === "waiting" ? standing : null;
  if (waiting === null && standing.kind !== "setup") return null;
  return (
    <View className="gap-3">
      {device.kind === "pending" ? <EnrollmentCode code={device.code} /> : null}
      {device.kind === "unsupported" ? (
        <Text className="font-sans text-sm text-foreground-muted">
          {gt`Open T3 Code on your iPhone or Mac to confirm.`}
        </Text>
      ) : null}
      {device.kind === "none" || (device.kind === "enrolled" && state.setUpAgain) ? (
        <Button
          label={
            device.kind === "none"
              ? gt`Set up this iPhone to confirm`
              : gt`Set up this iPhone again`
          }
          tone={device.kind === "none" ? "primary" : "secondary"}
          fullWidth
          disabled={busy}
          onPress={() => void card.setUp()}
        />
      ) : null}
      {waiting !== null ? (
        <View className="flex-row gap-3">
          <View className="flex-1">
            <Button
              label={gt({ context: "verb, refuses to send the email" })`Reject`}
              tone="danger"
              fullWidth
              disabled={busy}
              onPress={() => void card.reject()}
            />
          </View>
          {device.kind === "enrolled" ? (
            <View className="flex-1">
              <Button
                label={waiting.statement.button}
                tone="primary"
                fullWidth
                disabled={busy}
                onPress={() => void card.confirm(waiting)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function EnrollmentCode(props: { readonly code: string }) {
  const gt = useGT();
  return (
    <View className="gap-1.5">
      <Text className="font-sans text-sm leading-5 text-foreground-muted">
        {gt`To let this iPhone confirm, run this in the life archive's folder on its computer, then type that computer's password:`}
      </Text>
      <Text className="font-mono text-sm text-foreground" selectable>
        {/* oxlint-disable-next-line t3code/no-untranslated-copy -- A command. */}
        {`npm run module -- mail device add ${props.code}`}
      </Text>
    </View>
  );
}
