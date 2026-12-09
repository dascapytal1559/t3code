import { defineRule, type ESTree } from "@oxlint/plugins";

const MESSAGE =
  'Metro loads this through importAll, which reads every react-native export; a lazy export whose native module is missing (PushNotificationIOS) throws and aborts the app. Import the names you use: import { Platform } from "react-native".';

const isReactNative = (source: ESTree.Node): boolean =>
  source.type === "Literal" && source.value === "react-native";

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow dynamic, namespace and export-all imports of react-native in mobile and shared client code.",
    },
  },
  create(context) {
    return {
      ImportExpression(node) {
        if (isReactNative(node.source)) context.report({ node, message: MESSAGE });
      },
      ImportDeclaration(node) {
        if (node.importKind === "type" || !isReactNative(node.source)) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            context.report({ node: specifier, message: MESSAGE });
          }
        }
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== "type" && isReactNative(node.source)) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
});
