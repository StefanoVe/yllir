import type {
  BoardModule,
  ChatView,
  CockpitSession,
  CockpitSessionView,
  CockpitState,
  CockpitStateView,
  ResolvedContent,
} from "../../../shared/src/cockpit-types.js";
export type Resolver = (module: BoardModule) => ResolvedContent;
export function stateView(
  state: CockpitState,
  resolve: Resolver,
  sessionId?: string,
): CockpitStateView {
  return {
    ...structuredClone(state),
    board: {
      ...structuredClone(state.board),
      modules: state.board.modules.map((module) => {
        const content = resolve(module);
        if (module.ref.type === "image" && sessionId)
          content.image = `/api/cockpit/sessions/${encodeURIComponent(sessionId)}/files/${encodeURIComponent(module.ref.path)}`;
        return { ...structuredClone(module), content };
      }),
    },
  };
}
/** The view of a session; a table also carries its open conversations (`chats`). */
export function sessionView(
  session: CockpitSession,
  resolve: Resolver,
  chats?: ChatView[],
): CockpitSessionView {
  return {
    ...structuredClone(session),
    state: stateView(session.state, resolve, session.id),
    ...(chats ? { chats } : {}),
  };
}
