import { isValidCalendarDate } from './fitnessCalculations';
import { ActiveTab } from '../types/navigation';
import { AnalyticsFocusSection, HistoryNavigationTarget } from '../types/tabViewState';

export type DeepLinkRouteAction =
  | { tab: Extract<ActiveTab, 'dashboard'> }
  | { tab: Extract<ActiveTab, 'history'>; target: HistoryNavigationTarget | null }
  | { tab: Extract<ActiveTab, 'analytics'>; focusSection: AnalyticsFocusSection | null }
  | { tab: Extract<ActiveTab, 'manage'> }
  | { tab: Extract<ActiveTab, 'session'>; routineId: string; workoutId: string };

const MAX_DEEP_LINK_LENGTH = 2048;
const MAX_ID_LENGTH = 128;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const VALID_ANALYTICS_SECTIONS = new Set<AnalyticsFocusSection>([
  'consistency',
  'frequency',
  'strength',
  'weekly-trends',
  'insights',
]);

function sanitizeSafeParam(raw: string | null | undefined, maxLen = MAX_ID_LENGTH): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen || CONTROL_CHAR_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function normalizePathSegments(parsed: URL): string[] | null {
  const protocol = parsed.protocol.toLowerCase();

  if (protocol === 'https:' || protocol === 'http:') {
    if (parsed.hostname.toLowerCase() !== 'gainlog.app' || parsed.port) {
      return null;
    }
    return parsed.pathname
      .split('/')
      .map((s) => {
        try {
          return decodeURIComponent(s).trim();
        } catch {
          return '';
        }
      })
      .filter(Boolean);
  }

  if (protocol === 'com.gainlog.app:') {
    if (parsed.port) {
      return null;
    }
    const rawPathSegments = parsed.pathname.split('/');
    const decodedPathSegments: string[] = [];
    for (const seg of rawPathSegments) {
      if (!seg) continue;
      try {
        const decoded = decodeURIComponent(seg).trim();
        if (decoded) decodedPathSegments.push(decoded);
      } catch {
        return null;
      }
    }

    const host = parsed.hostname.trim();
    const lowerHost = host.toLowerCase();
    // Custom scheme links can arrive either as:
    // - com.gainlog.app://history?date=2026-10-12  (route is in hostname)
    // - com.gainlog.app:///history?date=2026-10-12 (hostname empty, route in pathname)
    // - com.gainlog.app://open/history             (container host 'open'/'app'/'gainlog.app')
    if (host && lowerHost !== 'open' && lowerHost !== 'app' && lowerHost !== 'gainlog.app') {
      return [host, ...decodedPathSegments];
    }
    return decodedPathSegments;
  }

  return null;
}

/**
 * Parses an incoming App Link (`https://gainlog.app/...` or `http://gainlog.app/...`) or
 * custom-scheme deep link (`com.gainlog.app://...`) into a validated internal navigation action.
 * Returns null for malformed, untrusted, or unrecognized URLs without throwing.
 */
export function parseDeepLinkUrl(rawUrl: string | null | undefined): DeepLinkRouteAction | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_DEEP_LINK_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  // Reject credential-bearing URLs (e.g. https://user:pass@gainlog.app/...)
  if (parsed.username || parsed.password) {
    return null;
  }

  const segments = normalizePathSegments(parsed);
  if (segments === null) {
    return null;
  }

  if (segments.length === 0) {
    return { tab: 'dashboard' };
  }

  const route = segments[0].toLowerCase();
  const params = parsed.searchParams;

  switch (route) {
    case 'dashboard':
    case 'home': {
      if (segments.length > 1) return null;
      return { tab: 'dashboard' };
    }

    case 'history': {
      if (segments.length > 2) return null;

      const rawDate = sanitizeSafeParam(params.get('date'), 20);
      const validDate = rawDate && isValidCalendarDate(rawDate) ? rawDate : undefined;

      const pathLogId = segments.length === 2 ? sanitizeSafeParam(segments[1]) : undefined;
      const queryLogId = sanitizeSafeParam(params.get('logId') ?? params.get('log'));
      const logId = pathLogId ?? queryLogId;

      const exerciseDefinitionId = sanitizeSafeParam(
        params.get('exerciseDefinitionId') ?? params.get('exerciseId') ?? params.get('exercise')
      );
      const searchQuery = sanitizeSafeParam(params.get('searchQuery') ?? params.get('q'));
      const rawView = sanitizeSafeParam(params.get('view'), 20)?.toLowerCase();
      const view = rawView === 'sessions' || rawView === 'exercises' ? rawView : undefined;

      const target: HistoryNavigationTarget = {};
      if (validDate) target.date = validDate;
      if (logId) target.logId = logId;
      if (exerciseDefinitionId) target.exerciseDefinitionId = exerciseDefinitionId;
      if (searchQuery) target.searchQuery = searchQuery;
      if (view) target.view = view;

      return {
        tab: 'history',
        target: Object.keys(target).length > 0 ? target : null,
      };
    }

    case 'analytics': {
      if (segments.length > 2) return null;
      const rawSection = (
        (segments.length === 2 ? segments[1] : null) ??
        params.get('section') ??
        params.get('focus') ??
        ''
      )
        .trim()
        .toLowerCase();

      const focusSection = VALID_ANALYTICS_SECTIONS.has(rawSection as AnalyticsFocusSection)
        ? (rawSection as AnalyticsFocusSection)
        : null;

      if (segments.length === 2 && !focusSection) {
        return null;
      }

      return {
        tab: 'analytics',
        focusSection,
      };
    }

    case 'manage': {
      if (segments.length > 1) return null;
      return { tab: 'manage' };
    }

    case 'session': {
      if (segments.length > 2) return null;
      const routineId = sanitizeSafeParam(
        segments.length === 2
          ? segments[1]
          : params.get('routineId') ?? params.get('routine') ?? params.get('workoutId') ?? params.get('workout')
      );
      if (!routineId) {
        return null;
      }
      return {
        tab: 'session',
        routineId,
        workoutId: routineId,
      };
    }

    default:
      return null;
  }
}
