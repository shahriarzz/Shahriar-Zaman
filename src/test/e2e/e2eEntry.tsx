import { StrictMode, Component, ErrorInfo, ReactNode } from 'react';
import { createRoot, Root } from 'react-dom/client';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
} from 'firebase/auth';
import App from '../../App';
import { auth, isFirebaseEmulatorEnabled } from '../../lib/firebase';
import {
  getPendingCloudReconciliationFromDb,
  getAllBackupsFromDb,
} from '../../utils/fitnessBackupDb';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/bebas-neue/400.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import '../../index.css';
import { ErrorFallback, Card, Input } from '../../components/ui';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class E2EErrorBoundary extends Component<Props, State> {
  public props!: Props;
  public setState!: (state: Partial<State> | ((prevState: State) => Partial<State>)) => void;
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('E2E Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <ErrorFallback
          error={this.state.error}
          onReset={() => this.setState({ hasError: false, error: null })}
        />
      );
    }
    return this.props.children;
  }
}

function E2EEmulatorGuard({ children }: { children: ReactNode }) {
  if (!isFirebaseEmulatorEnabled) {
    throw new Error('[GAINLOG E2E Harness] Refusing to boot e2eEntry outside VITE_FIREBASE_USE_EMULATOR=true mode.');
  }
  return <>{children}</>;
}

if (isFirebaseEmulatorEnabled) {
  (window as any).__GAINLOG_E2E__ = {
    auth: {
      async signInOrCreate(email: string, password = 'e2e-password-123') {
        try {
          const cred = await createUserWithEmailAndPassword(auth, email, password);
          return { uid: cred.user.uid, email: cred.user.email };
        } catch (err: any) {
          if (err?.code === 'auth/email-already-in-use') {
            const cred = await signInWithEmailAndPassword(auth, email, password);
            return { uid: cred.user.uid, email: cred.user.email };
          }
          throw err;
        }
      },
      async signOut() {
        await fbSignOut(auth);
      },
      getCurrentUid() {
        return auth.currentUser?.uid ?? null;
      },
    },
    inspect: {
      getPendingCloudSync(uid: string) {
        return getPendingCloudReconciliationFromDb(uid);
      },
      getBackups() {
        return getAllBackupsFromDb();
      },
    },
    ui: (() => {
      let probeRoot: Root | null = null;
      let probeHost: HTMLElement | null = null;
      return {
        mountFilledInputProbe(placeholder = 'Filled placeholder') {
          if (probeRoot) {
            probeRoot.unmount();
            probeRoot = null;
          }
          if (probeHost) {
            probeHost.remove();
            probeHost = null;
          }
          const host = document.createElement('div');
          host.id = 'gainlog-e2e-ui-probe';
          host.className = 'p-4';
          document.body.appendChild(host);
          probeHost = host;
          probeRoot = createRoot(host);
          probeRoot.render(
            <Card variant="standard" padding="standard">
              <Input
                data-testid="e2e-filled-input-probe"
                variant="filled"
                placeholder={placeholder}
                aria-label="Filled input contrast probe"
              />
            </Card>
          );
        },
        unmountUiProbes() {
          if (probeRoot) {
            probeRoot.unmount();
            probeRoot = null;
          }
          if (probeHost) {
            probeHost.remove();
            probeHost = null;
          }
        },
      };
    })(),
  };
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <E2EErrorBoundary>
      <E2EEmulatorGuard>
        <App />
      </E2EEmulatorGuard>
    </E2EErrorBoundary>
  </StrictMode>
);
