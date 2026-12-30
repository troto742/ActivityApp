import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import {
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from "@microsoft/signalr";
import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from "expo-camera";
import Constants from "expo-constants";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import * as Sharing from "expo-sharing";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  Share,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  initialWindowMetrics,
  SafeAreaProvider,
  SafeAreaView,
} from "react-native-safe-area-context";
import { AccessibleButton } from "./AccessibleButton";
import { CatalogPicker } from "./CatalogPicker";
import {
  agendaBoardStatuses,
  filterTasksByBoard,
  moveAgendaStatus,
  normalizeAgendaStatus,
} from "./agendaBoard";
import { createAuthSessionManager } from "./authSession";
import { confirmDestructiveAction } from "./confirmation";
import {
  commonEvents, commonIssues, commonTimes, commonUnits,
  documentTitles, homeLocations, pantryIngredients, shoppingListNames,
  stockLocations,
} from "./formPresets";
import { HomeSwitcher } from "./HomeSwitcher";
import { findMealTemplate, mealTemplateNames, mealTemplates, recipeDiets, type MealTemplate, type RecipeDiet } from "./mealTemplates";
import { TaskCreationFields } from "./TaskCreationFields";
import { homeDay, routineOptions, TodayPanel, usableHomeTimeZone, type TodayAction } from "./TodayPanel";
import { QuickChoices } from "./QuickChoices";
import { ShoppingDraft, type DraftProduct, type DraftRows } from "./ShoppingDraft";
import { RecipeSuggestionList, type RecipeSuggestion } from "./RecipeSuggestionList";
import { MealTemplateDialog } from "./MealTemplateDialog";
import { RunOutDialog } from "./RunOutDialog";
import { PlanRecipeDialog, type RecipePlan } from "./PlanRecipeDialog";
import { ReceiptReviewDialog } from "./ReceiptReviewDialog";
import { RoutineRotationFields } from "./RoutineRotationFields";
import {
  buildWebInvitationLink,
  getInvitationToken,
  getPasswordResetToken,
} from "./invitationLink";
import {
  mealSlots,
  mealWeekDates,
  mealWeekLabel,
  normalizeMealType,
  shiftMealDate,
  type MealSlotType,
} from "./mealPlanner";
import { createOfflineQueue } from "./offlineQueue";
import {
  hasShoppingItem,
  findCatalogProduct,
  normalizeShoppingName,
  productCategories,
} from "./shoppingPresets";

const API =
  process.env.EXPO_PUBLIC_API_URL ??
  (Platform.OS === "web" && process.env.EXPO_PUBLIC_SAME_ORIGIN === "true"
    ? globalThis.location.origin
    : "https://casa.troto.es");
const client = new QueryClient();
type Home = { id: string; name: string; role: string; timeZone?: string };
type Kind = "tasks" | "events" | "meals" | "products" | "shopping-lists";
type HomeTab = Kind | "today";
const mainTabs = ["today", "events", "tasks", "meals", "products"] as const;

if (Platform.OS !== "web")
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });

const sessionStorage = {
  get: (key: string) =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.getItem(key) ?? null)
      : SecureStore.getItemAsync(key),
  set: (key: string, value: string) =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.setItem(key, value))
      : SecureStore.setItemAsync(key, value),
  remove: (key: string) =>
    Platform.OS === "web"
      ? Promise.resolve(globalThis.localStorage?.removeItem(key))
      : SecureStore.deleteItemAsync(key),
};

let unauthorizedListener: (() => void) | null = null;
const authSession = createAuthSessionManager({ api: API, storage: sessionStorage });
const clearAuthSession = authSession.clear;
const getAccessToken = authSession.getAccessToken;
const refreshAccessToken = authSession.refresh;
const storeAuthSession = authSession.store;

async function request(
  path: string,
  options: RequestInit = {},
  allowRefresh = true,
) {
  const token = await getAccessToken();
  const isFormData = options.body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(!isFormData ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) {
    const message = (await response.text()) || `Error ${response.status}`;
    if (
      response.status === 401 &&
      token &&
      allowRefresh &&
      !path.startsWith("/api/auth/")
    ) {
      const refreshedToken = await refreshAccessToken();
      if (refreshedToken) return request(path, options, false);
    }
    if (response.status === 401 && token && !path.startsWith("/api/auth/")) {
      await clearAuthSession();
      unauthorizedListener?.();
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function isNetworkError(error: unknown) {
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      /network request failed|failed to fetch/i.test(error.message))
  );
}
const offlineQueue = createOfflineQueue({
  storage: AsyncStorage,
  isNetworkError,
  execute: (command) =>
    request(command.path, { method: command.method, body: command.body }),
});
async function queueableRequest(
  homeId: string,
  path: string,
  options: RequestInit,
) {
  try {
    return await request(path, options);
  } catch (error) {
    if (!isNetworkError(error)) throw error;
    await offlineQueue.enqueue(homeId, path, options);
    return { queued: true };
  }
}

function useOfflineQueue(queryClient: QueryClient) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let active = true;
    void offlineQueue
      .read()
      .then((commands) => active && setCount(commands.length));
    const subscriber = (nextCount: number, resource?: string) => {
      setCount(nextCount);
      if (resource) queryClient.invalidateQueries({ queryKey: [resource] });
      if (resource === "tasks") {
        queryClient.invalidateQueries({ queryKey: ["agenda-tasks"] });
        queryClient.invalidateQueries({ queryKey: ["task-boards"] });
      }
      if (resource === "meals") queryClient.invalidateQueries({ queryKey: ["recipes"] });
      if (resource === "task-boards") {
        queryClient.invalidateQueries({ queryKey: ["tasks"] });
        queryClient.invalidateQueries({ queryKey: ["agenda-tasks"] });
      }
      if (resource === "products") {
        queryClient.invalidateQueries({ queryKey: ["alerts"] });
        queryClient.invalidateQueries({ queryKey: ["inventory-batches"] });
      }
      if (resource === "shopping-lists")
      {
        queryClient.invalidateQueries({ queryKey: ["budget"] });
        queryClient.invalidateQueries({ queryKey: ["products"] });
        queryClient.invalidateQueries({ queryKey: ["alerts"] });
      }
    };
    const unsubscribeQueue = offlineQueue.subscribe(subscriber);
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false)
        void offlineQueue.flush();
    });
    return () => {
      active = false;
      unsubscribeQueue();
      unsubscribe();
    };
  }, [queryClient]);
  return count;
}

async function configureNotifications() {
  if (Platform.OS === "web") return "web" as const;
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync("reminders", {
      name: "Recordatorios",
      importance: 4,
      sound: "default",
    });
  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== "granted")
    permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== "granted")
    throw new Error(
      "Activa el permiso de notificaciones para recibir recordatorios.",
    );
  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId;
  if (!projectId) {
    await sessionStorage.set("notificationMode", "local");
    return "local" as const;
  }
  try {
    const expoPushToken = (
      await Notifications.getExpoPushTokenAsync({ projectId })
    ).data;
    await request("/api/devices", {
      method: "POST",
      body: JSON.stringify({ expoPushToken, platform: Platform.OS }),
    });
    await sessionStorage.set("notificationMode", "remote");
    return "remote" as const;
  } catch {
    await sessionStorage.set("notificationMode", "local");
    return "local" as const;
  }
}
async function scheduleLocalReminder(
  title: string,
  scheduledAt: Date,
  reminderId: string,
) {
  if (
    Platform.OS === "web" ||
    (await sessionStorage.get("notificationMode")) === "remote"
  )
    return;
  const notificationId = await Notifications.scheduleNotificationAsync({
    content: { title: "Home Manager", body: title, sound: "default" },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: scheduledAt,
      channelId: Platform.OS === "android" ? "reminders" : undefined,
    },
  });
  await sessionStorage.set(`localReminder:${reminderId}`, notificationId);
}
async function cancelLocalReminder(reminderId: string) {
  if (Platform.OS === "web") return;
  const notificationId = await sessionStorage.get(
    `localReminder:${reminderId}`,
  );
  if (notificationId) {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
    await sessionStorage.remove(`localReminder:${reminderId}`);
  }
}

function messageFrom(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Ha ocurrido un error inesperado.";
}

type RealtimeStatus = "connecting" | "connected" | "reconnecting" | "offline";
type HomeChangedMessage = {
  homeId: string;
  resource: string;
  changedAt: string;
};

function useHomeRealtime(homeId: string | undefined, queryClient: QueryClient) {
  const [status, setStatus] = useState<RealtimeStatus>("offline");

  useEffect(() => {
    if (!homeId) return;

    let disposed = false;
    const connection = new HubConnectionBuilder()
      .withUrl(`${API}/hubs/home`, {
        accessTokenFactory: async () =>
          (await getAccessToken()) ?? "",
      })
      .withAutomaticReconnect([0, 2000, 10000, 30000])
      .configureLogging(__DEV__ ? LogLevel.Information : LogLevel.Warning)
      .build();

    const refreshResource = ({
      homeId: changedHomeId,
      resource,
    }: HomeChangedMessage) => {
      if (changedHomeId.toLowerCase() !== homeId.toLowerCase()) return;

      queryClient.invalidateQueries({ queryKey: [resource, homeId] });
      if (["products", "recipes", "meals", "shopping-lists"].includes(resource))
        queryClient.invalidateQueries({ queryKey: ["recipe-suggestions", homeId] });
      if (resource === "tasks") {
        queryClient.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
        queryClient.invalidateQueries({ queryKey: ["reminders", homeId] });
        queryClient.invalidateQueries({ queryKey: ["task-boards", homeId] });
      }
      if (resource === "members") {
        queryClient.invalidateQueries({ queryKey: ["tasks", homeId] });
        queryClient.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      }
      if (resource === "meals") queryClient.invalidateQueries({ queryKey: ["recipes", homeId] });
      if (resource === "task-boards") {
        queryClient.invalidateQueries({ queryKey: ["tasks", homeId] });
        queryClient.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      }
      if (resource === "products") {
        queryClient.invalidateQueries({ queryKey: ["alerts", homeId] });
        queryClient.invalidateQueries({ queryKey: ["inventory-batches", homeId] });
      }
      if (resource === "shopping-lists")
      {
        queryClient.invalidateQueries({ queryKey: ["budget", homeId] });
        queryClient.invalidateQueries({ queryKey: ["products", homeId] });
        queryClient.invalidateQueries({ queryKey: ["alerts", homeId] });
      }
    };

    connection.on("HomeChanged", refreshResource);
    connection.onreconnecting(() => setStatus("reconnecting"));
    connection.onreconnected(async () => {
      try {
        await connection.invoke("JoinHome", homeId);
        setStatus("connected");
      } catch {
        setStatus("offline");
      }
    });
    connection.onclose(() => setStatus("offline"));

    const start = async () => {
      setStatus("connecting");
      try {
        await connection.start();
        if (disposed) return;
        await connection.invoke("JoinHome", homeId);
        if (!disposed) setStatus("connected");
      } catch (error) {
        if (!disposed) {
          setStatus("offline");
          if (__DEV__) console.warn("SignalR no pudo conectarse", error);
        }
      }
    };
    void start();

    return () => {
      disposed = true;
      connection.off("HomeChanged", refreshResource);
      if (connection.state !== HubConnectionState.Disconnected)
        void connection.stop();
    };
  }, [homeId, queryClient]);

  return status;
}

function Login({ onDone }: { onDone: () => void }) {
  const { width } = useWindowDimensions();
  const wideAuth = width >= 820;
  const [register, setRegister] = useState(false),
    [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetToken, setResetToken] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [repeatResetPassword, setRepeatResetPassword] = useState("");
  useEffect(() => {
    let active = true;
    const openReset = (url: string | null) => {
      if (!active) return;
      const token = getPasswordResetToken(url);
      if (token) {
        setResetToken(token);
        setResetOpen(true);
      }
    };
    void Linking.getInitialURL().then(openReset);
    const subscription = Linking.addEventListener("url", ({ url }) =>
      openReset(url),
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const mutation = useMutation({
    mutationFn: async () => {
      if (register)
        await request("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({ name, email, password }),
        });
      const result = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      await storeAuthSession(result);
    },
    onSuccess: onDone,
    onError: (e) => Alert.alert("No se pudo acceder", e.message),
  });
  const resetRequest = useMutation({
    mutationFn: () =>
      request("/api/auth/password-reset/request", {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    onSuccess: (result: { message: string; developmentToken?: string }) => {
      if (result.developmentToken) setResetToken(result.developmentToken);
      Alert.alert("Solicitud recibida", result.message);
    },
    onError: (error) =>
      Alert.alert("No se pudo solicitar la recuperación", messageFrom(error)),
  });
  const resetConfirm = useMutation({
    mutationFn: () =>
      request("/api/auth/password-reset/confirm", {
        method: "POST",
        body: JSON.stringify({ token: resetToken, newPassword: resetPassword }),
      }),
    onSuccess: () => {
      setResetOpen(false);
      setResetToken("");
      setResetPassword("");
      setRepeatResetPassword("");
      Alert.alert(
        "Contraseña actualizada",
        "Ya puedes iniciar sesión con tu nueva contraseña.",
      );
    },
    onError: (error) =>
      Alert.alert("No se pudo restablecer la contraseña", messageFrom(error)),
  });
  const canConfirmReset =
    resetToken.trim().length > 0 &&
    resetPassword.length >= 10 &&
    resetPassword === repeatResetPassword;
  const hasWebInvitation = Platform.OS === "web" && !!getInvitationToken(globalThis.location.href);
  return (
    <SafeAreaView style={styles.authPage}>
      <View style={styles.authGlowTop} />
      <View style={styles.authGlowBottom} />
      <ScrollView contentContainerStyle={[styles.authPageScroll, !wideAuth && styles.authPageScrollCompact]}>
        <View style={[styles.authFrame, wideAuth && styles.authFrameWide]}>
        <View style={[styles.authHero, wideAuth ? styles.authHeroWide : styles.authHeroCompact]}>
          <View style={styles.authBrandMark}>
            <Text style={styles.authBrandMarkText}>⌂</Text>
          </View>
          <Text style={styles.authEyebrow}>HOME MANAGER</Text>
          <Text style={[styles.authHeroTitle, !wideAuth && styles.authHeroTitleCompact]} accessibilityRole="header">
            Tu hogar, más fácil de cuidar.
          </Text>
          {wideAuth && <Text style={styles.authHeroText}>
            Organiza tareas, comidas, compras e inventario en un mismo lugar,
            compartido con las personas de casa.
          </Text>}
          {wideAuth && <View style={styles.authFeatureList}>
            {[
              "Todo el hogar coordinado",
              "Rutinas y menús a la vista",
              "Datos privados y sincronizados",
            ].map((feature) => (
              <View key={feature} style={styles.authFeatureRow}>
                <View style={styles.authFeatureDot} />
                <Text style={styles.authFeatureText}>{feature}</Text>
              </View>
            ))}
          </View>}
        </View>
        <View style={[styles.authCard, !wideAuth && styles.authCardCompact]}>
          <Text style={styles.eyebrow}>
            {register ? "NUEVO HOGAR" : "BIENVENIDA"}
          </Text>
          <Text style={styles.authCardTitle}>
            {register ? "Crea tu cuenta" : "Entra en tu hogar"}
          </Text>
          {hasWebInvitation && (
            <Text style={styles.muted}>
              Usa el correo al que enviaron la invitación. Podrás aceptarla al entrar.
            </Text>
          )}
          <Text style={styles.authCardSubtitle}>
            {register
              ? "Empieza a organizar la casa en unos segundos."
              : "Continúa donde lo dejaste."}
          </Text>
          <View style={styles.authFields}>
            {register && (
              <TextInput
                style={styles.input}
                accessibilityLabel="Nombre"
                placeholder="Tu nombre"
                value={name}
                onChangeText={setName}
              />
            )}
            <TextInput
              style={styles.input}
              accessibilityLabel="Correo electrónico"
              placeholder="Correo electrónico"
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
            />
            <TextInput
              style={styles.input}
              accessibilityLabel="Contraseña"
              placeholder="Contraseña"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
          </View>
          <Button
            label={
              mutation.isPending
                ? "Un momento…"
                : register
                  ? "Crear cuenta"
                  : "Entrar"
            }
            onPress={() => mutation.mutate()}
          />
          <View style={styles.authLinks}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                register ? "Ya tengo cuenta" : "Crear una cuenta"
              }
              onPress={() => setRegister(!register)}
            >
              <Text style={styles.link}>
                {register ? "Ya tengo cuenta" : "Crear una cuenta"}
              </Text>
            </Pressable>
            {!register && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Recuperar contraseña"
                onPress={() => setResetOpen(true)}
              >
                <Text style={styles.link}>He olvidado mi contraseña</Text>
              </Pressable>
            )}
          </View>
        </View>
        </View>
      </ScrollView>
      <Modal
        visible={resetOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setResetOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <ScrollView contentContainerStyle={styles.modalScrollContent}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle} accessibilityRole="header">
                  Recuperar contraseña
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar recuperación de contraseña"
                  style={styles.closeButton}
                  onPress={() => setResetOpen(false)}
                >
                  <Text style={styles.closeButtonText}>×</Text>
                </Pressable>
              </View>
              <Text style={styles.muted}>
                Solicita el enlace con el correo de tu cuenta. La respuesta no
                revelará si el correo está registrado.
              </Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Correo para recuperar contraseña"
                placeholder="Correo"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
              <AccessibleButton
                label="Solicitar enlace"
                busy={resetRequest.isPending}
                disabled={!email.trim()}
                style={styles.secondaryButton}
                textStyle={styles.secondaryButtonText}
                onPress={() => resetRequest.mutate()}
              />
              <Text style={styles.fieldLabel}>Token recibido</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Token de recuperación"
                placeholder="Se completa al abrir el enlace"
                autoCapitalize="none"
                value={resetToken}
                onChangeText={setResetToken}
              />
              <TextInput
                style={styles.input}
                accessibilityLabel="Nueva contraseña recuperada"
                placeholder="Nueva contraseña"
                secureTextEntry
                value={resetPassword}
                onChangeText={setResetPassword}
              />
              <TextInput
                style={styles.input}
                accessibilityLabel="Repetir contraseña recuperada"
                placeholder="Repite la contraseña"
                secureTextEntry
                value={repeatResetPassword}
                onChangeText={setRepeatResetPassword}
              />
              <AccessibleButton
                label="Guardar nueva contraseña"
                busy={resetConfirm.isPending}
                disabled={!canConfirmReset}
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() => resetConfirm.mutate()}
              />
            </View>
          </ScrollView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

type CalendarItem = {
  id: string;
  title: string;
  startsAt?: string;
  dueAt?: string;
  status?: string;
};
type Member = {
  userId: string;
  name: string;
  email: string;
  role: string;
  isCurrentUser: boolean;
};
type HomeInvitation = {
  id: string;
  email: string;
  token: string;
  expiresAt: string;
  inviteUrl: string;
};
type ChecklistItem = {
  id: string;
  title: string;
  isCompleted: boolean;
  position: number;
};
type TaskItem = CalendarItem & {
  boardId?: string | null;
  description?: string;
  priority: string;
  assignedUserId?: string;
  checklist: ChecklistItem[];
  repeatEveryDays?: number | null;
};
type TaskBoardDefinition = {
  id: string;
  name: string;
  description?: string | null;
  taskCount: number;
};
function AgendaCalendar({
  events,
  tasks,
  boards,
  members,
  homeId,
  isLoading,
}: {
  events: CalendarItem[];
  tasks: TaskItem[];
  boards: TaskBoardDefinition[];
  members: Member[];
  homeId: string;
  isLoading: boolean;
}) {
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const today = new Date();
  const [agendaView, setAgendaView] = useState<"calendar" | "board">(
    "calendar",
  );
  const [selectedTaskBoard, setSelectedTaskBoard] = useState("all");
  const [boardCreateOpen, setBoardCreateOpen] = useState(false);
  const [boardName, setBoardName] = useState("");
  const [boardDescription, setBoardDescription] = useState("");
  const [boardTemplate, setBoardTemplate] = useState<string>();
  const [boardAssignmentTask, setBoardAssignmentTask] = useState<TaskItem>();
  const closeBoardCreator = () => {
    setBoardCreateOpen(false);
    setBoardName("");
    setBoardDescription("");
    setBoardTemplate(undefined);
  };
  const [month, setMonth] = useState(
    new Date(today.getFullYear(), today.getMonth(), 1),
  );
  const [selected, setSelected] = useState(toDateKey(today));
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const cells = Array.from(
    { length: 42 },
    (_, index) =>
      new Date(month.getFullYear(), month.getMonth(), index - offset + 1),
  );
  const entries = [
    ...events.map((x) => ({ ...x, kind: "Evento", date: x.startsAt })),
    ...tasks.map((x) => ({ ...x, kind: "Tarea", date: x.dueAt })),
  ].filter((x) => x.date);
  const selectedEntries = entries.filter(
    (x) => toDateKey(new Date(x.date!)) === selected,
  );
  const moveMonth = (amount: number) =>
    setMonth(
      (current) =>
        new Date(current.getFullYear(), current.getMonth() + amount, 1),
    );
  const updateAgendaTask = useMutation({
    mutationFn: async ({
      taskId,
      status,
    }: {
      taskId: string;
      status: string;
    }) => {
      const pending =
        status === "Completed"
          ? ((await request(
              `/api/homes/${homeId}/reminders`,
            )) as ReminderItem[])
          : [];
      const result = await queueableRequest(
        homeId,
        `/api/homes/${homeId}/tasks/${taskId}`,
        { method: "PATCH", body: JSON.stringify({ status }) },
      );
      await Promise.all(
        pending
          .filter(
            (reminder) =>
              reminder.targetType === "Task" &&
              reminder.targetId === taskId &&
              !reminder.sentAt,
          )
          .map((reminder) => cancelLocalReminder(reminder.id)),
      );
      return result;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["reminders", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo mover la tarea", messageFrom(error)),
  });
  const createBoard = useMutation({
    mutationFn: () =>
      request(`/api/homes/${homeId}/task-boards`, {
        method: "POST",
        body: JSON.stringify({
          name: boardName.trim(),
          description: boardDescription.trim() || null,
          template: boardTemplate ?? null,
        }),
      }) as Promise<TaskBoardDefinition>,
    onSuccess: (board) => {
      setSelectedTaskBoard(board.id);
      setBoardName("");
      setBoardDescription("");
      setBoardTemplate(undefined);
      setBoardCreateOpen(false);
      qc.invalidateQueries({ queryKey: ["task-boards", homeId] });
      qc.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["tasks", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo crear el tablero", messageFrom(error)),
  });
  const assignBoard = useMutation({
    mutationFn: ({
      taskId,
      boardId,
    }: {
      taskId: string;
      boardId: string | null;
    }) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/tasks/${taskId}/board`,
        { method: "PATCH", body: JSON.stringify({ boardId }) },
      ),
    onSuccess: () => {
      setBoardAssignmentTask(undefined);
      qc.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["task-boards", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo cambiar el tablero", messageFrom(error)),
  });
  const removeBoard = useMutation({
    mutationFn: (boardId: string) =>
      request(`/api/homes/${homeId}/task-boards/${boardId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setSelectedTaskBoard("all");
      qc.invalidateQueries({ queryKey: ["task-boards", homeId] });
      qc.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
      qc.invalidateQueries({ queryKey: ["tasks", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo eliminar el tablero", messageFrom(error)),
  });
  const boardEvents = events
    .filter(
      (event) =>
        event.startsAt &&
        new Date(event.startsAt).getTime() >=
          new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime(),
    )
    .sort(
      (left, right) =>
        new Date(left.startsAt!).getTime() - new Date(right.startsAt!).getTime(),
    )
    .slice(0, 8);
  const columnWidth = Math.min(300, Math.max(252, (width - 72) / 4));
  const selectedBoard = boards.find(
    (board) => board.id === selectedTaskBoard,
  );
  const displayedTasks = filterTasksByBoard(tasks, selectedTaskBoard);
  if (isLoading) return <ActivityIndicator />;
  return (
    <>
      <ScrollView contentContainerStyle={styles.calendarScroll}>
      <View style={styles.agendaViewSelector}>
        {(
          [
            ["calendar", "Calendario"],
            ["board", "Tablero"],
          ] as const
        ).map(([value, label]) => (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityLabel={`Vista ${label}`}
            accessibilityState={{ selected: agendaView === value }}
            style={[
              styles.agendaViewButton,
              agendaView === value && styles.agendaViewButtonActive,
            ]}
            onPress={() => setAgendaView(value)}
          >
            <Text
              style={[
                styles.agendaViewButtonText,
                agendaView === value && styles.agendaViewButtonTextActive,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {agendaView === "calendar" ? (
        <>
          <View style={styles.monthHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mes anterior"
              onPress={() => moveMonth(-1)}
              style={styles.monthButton}
            >
              <Text style={styles.monthButtonText}>‹</Text>
            </Pressable>
            <Text style={styles.monthTitle}>
              {month.toLocaleDateString("es-ES", {
                month: "long",
                year: "numeric",
              })}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mes siguiente"
              onPress={() => moveMonth(1)}
              style={styles.monthButton}
            >
              <Text style={styles.monthButtonText}>›</Text>
            </Pressable>
          </View>
          <View style={styles.weekRow}>
            {["L", "M", "X", "J", "V", "S", "D"].map((day) => (
              <Text key={day} style={styles.weekDay}>
                {day}
              </Text>
            ))}
          </View>
          <View style={styles.calendarGrid}>
            {cells.map((date) => {
              const key = toDateKey(date);
              const dayEntries = entries.filter(
                (x) => toDateKey(new Date(x.date!)) === key,
              );
              const inMonth = date.getMonth() === month.getMonth();
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={`${date.toLocaleDateString("es-ES")}, ${dayEntries.length} elementos`}
                  accessibilityState={{ selected: key === selected }}
                  style={[
                    styles.dayCell,
                    key === selected && styles.selectedDay,
                  ]}
                  onPress={() => setSelected(key)}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      !inMonth && styles.outsideDay,
                      key === toDateKey(today) && styles.today,
                    ]}
                  >
                    {date.getDate()}
                  </Text>
                  <View style={styles.dots}>
                    {dayEntries.slice(0, 3).map((entry) => (
                      <View
                        key={`${entry.kind}-${entry.id}`}
                        style={[
                          styles.dot,
                          entry.kind === "Tarea" && styles.taskDot,
                        ]}
                      />
                    ))}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.selectedTitle}>
            {new Date(`${selected}T12:00:00`).toLocaleDateString("es-ES", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </Text>
          {selectedEntries.length ? (
            selectedEntries.map((entry) => (
              <View
                key={`${entry.kind}-${entry.id}`}
                style={styles.agendaEntry}
              >
                <View
                  style={[
                    styles.entryMarker,
                    entry.kind === "Tarea" && styles.taskMarker,
                  ]}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{entry.title}</Text>
                  <Text style={styles.agendaEntryMeta}>
                    {entry.kind}
                    {entry.status
                      ? ` · ${statusLabels[entry.status] ?? entry.status}`
                      : ""}
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <View style={styles.empty}>
              <Text style={styles.muted}>
                No hay eventos ni tareas para este día.
              </Text>
            </View>
          )}
        </>
      ) : (
        <View style={styles.agendaBoard}>
          <View style={styles.taskBoardPickerHeader}>
            <Text style={styles.agendaSectionTitle}>Mis tableros</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Crear tablero"
              style={styles.taskBoardCreateButton}
              onPress={() => setBoardCreateOpen(true)}
            >
              <Text style={styles.taskBoardCreateText}>＋ Nuevo tablero</Text>
            </Pressable>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.taskBoardPicker}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedTaskBoard === "all" }}
              style={[
                styles.taskBoardChip,
                selectedTaskBoard === "all" && styles.taskBoardChipActive,
              ]}
              onPress={() => setSelectedTaskBoard("all")}
            >
              <Text style={styles.taskBoardChipText}>Todos</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                selected: selectedTaskBoard === "unassigned",
              }}
              style={[
                styles.taskBoardChip,
                selectedTaskBoard === "unassigned" &&
                  styles.taskBoardChipActive,
              ]}
              onPress={() => setSelectedTaskBoard("unassigned")}
            >
              <Text style={styles.taskBoardChipText}>Sin tablero</Text>
            </Pressable>
            {boards.map((board) => (
              <Pressable
                key={board.id}
                accessibilityRole="button"
                accessibilityLabel={`Abrir tablero ${board.name}`}
                accessibilityState={{
                  selected: selectedTaskBoard === board.id,
                }}
                style={[
                  styles.taskBoardChip,
                  selectedTaskBoard === board.id &&
                    styles.taskBoardChipActive,
                ]}
                onPress={() => setSelectedTaskBoard(board.id)}
              >
                <Text style={styles.taskBoardChipText}>{board.name}</Text>
                <Text style={styles.taskBoardChipCount}>{board.taskCount}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={styles.agendaBoardIntro}>
            <View style={{ flex: 1 }}>
              <Text style={styles.agendaBoardTitle}>
                {selectedBoard?.name ??
                  (selectedTaskBoard === "unassigned"
                    ? "Tareas sin tablero"
                    : "Todos los tableros")}
              </Text>
              <Text style={styles.agendaBoardSubtitle}>
                {selectedBoard?.description ||
                  "Mueve cada tarjeta según avance el trabajo."}
              </Text>
            </View>
            <View style={styles.taskBoardSummaryActions}>
              <Text style={styles.agendaBoardTotal}>
                {displayedTasks.length} tareas
              </Text>
              {selectedBoard && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Eliminar tablero ${selectedBoard.name}`}
                  style={styles.taskBoardDeleteButton}
                  disabled={removeBoard.isPending}
                  onPress={() =>
                    confirmDestructiveAction(
                      "Eliminar tablero",
                      `Las tareas de “${selectedBoard.name}” quedarán sin tablero, pero no se borrarán.`,
                      "Eliminar",
                      () => removeBoard.mutate(selectedBoard.id),
                    )
                  }
                >
                  <Text style={styles.taskBoardDeleteText}>Eliminar</Text>
                </Pressable>
              )}
            </View>
          </View>
          <Text style={styles.agendaSectionTitle}>Próximos eventos</Text>
          {boardEvents.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.agendaEventStrip}
            >
              {boardEvents.map((event) => (
                <View key={event.id} style={styles.agendaEventCard}>
                  <Text style={styles.agendaEventDate}>
                    {new Date(event.startsAt!).toLocaleDateString("es-ES", {
                      day: "numeric",
                      month: "short",
                    })}
                  </Text>
                  <Text style={styles.agendaEventTitle}>{event.title}</Text>
                  <Text style={styles.agendaEventTime}>
                    {new Date(event.startsAt!).toLocaleTimeString("es-ES", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </Text>
                </View>
              ))}
            </ScrollView>
          ) : (
            <Text style={styles.agendaBoardEmpty}>No hay próximos eventos.</Text>
          )}
          <Text style={styles.agendaSectionTitle}>Tareas por estado</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.agendaColumns}
          >
            {agendaBoardStatuses.map((status, statusIndex) => {
              const columnTasks = displayedTasks
                .filter((task) => normalizeAgendaStatus(task.status) === status)
                .sort((left, right) => {
                  if (!left.dueAt) return 1;
                  if (!right.dueAt) return -1;
                  return (
                    new Date(left.dueAt).getTime() -
                    new Date(right.dueAt).getTime()
                  );
                });
              return (
                <View
                  key={status}
                  style={[
                    styles.agendaColumn,
                    { width: columnWidth },
                    status === "Pending" && styles.agendaColumnPending,
                    status === "InProgress" && styles.agendaColumnInProgress,
                    status === "Postponed" && styles.agendaColumnPostponed,
                    status === "Completed" && styles.agendaColumnCompleted,
                  ]}
                >
                  <View style={styles.agendaColumnHeader}>
                    <Text style={styles.agendaColumnTitle}>
                      {statusLabels[status]}
                    </Text>
                    <Text style={styles.agendaColumnCount}>
                      {columnTasks.length}
                    </Text>
                  </View>
                  {columnTasks.length ? (
                    columnTasks.map((task) => {
                      const member = members.find(
                        (candidate) =>
                          candidate.userId === task.assignedUserId,
                      );
                      const completedSteps =
                        task.checklist?.filter((item) => item.isCompleted)
                          .length ?? 0;
                      const totalSteps = task.checklist?.length ?? 0;
                      return (
                        <View key={task.id} style={styles.agendaTaskCard}>
                          <View style={styles.agendaTaskTopRow}>
                            <Text style={styles.agendaTaskTitle}>
                              {task.title}
                            </Text>
                            <Text
                              style={[
                                styles.agendaPriority,
                                task.priority === "High" &&
                                  styles.agendaPriorityHigh,
                                task.priority === "Urgent" &&
                                  styles.agendaPriorityUrgent,
                              ]}
                            >
                              {priorityLabels[task.priority] ?? task.priority}
                            </Text>
                          </View>
                          {task.description ? (
                            <Text
                              style={styles.agendaTaskDescription}
                              numberOfLines={2}
                            >
                              {task.description}
                            </Text>
                          ) : null}
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Cambiar tablero de ${task.title}`}
                            style={styles.agendaTaskBoardButton}
                            onPress={() => setBoardAssignmentTask(task)}
                          >
                            <Text style={styles.agendaTaskBoardText}>
                              {boards.find((board) => board.id === task.boardId)
                                ?.name ?? "Sin tablero"}{" "}
                              · Cambiar
                            </Text>
                          </Pressable>
                          <View style={styles.agendaTaskMetaRow}>
                            <Text style={styles.agendaTaskMeta}>
                              {member?.name ?? "Sin asignar"}
                            </Text>
                            <Text style={styles.agendaTaskMeta}>
                              {task.dueAt
                                ? new Date(task.dueAt).toLocaleDateString(
                                    "es-ES",
                                    { day: "numeric", month: "short" },
                                  )
                                : "Sin fecha"}
                            </Text>
                          </View>
                          {totalSteps > 0 && (
                            <View style={styles.agendaChecklistSummary}>
                              <View style={styles.agendaChecklistTrack}>
                                <View
                                  style={[
                                    styles.agendaChecklistProgress,
                                    {
                                      width: `${(completedSteps / totalSteps) * 100}%`,
                                    },
                                  ]}
                                />
                              </View>
                              <Text style={styles.agendaChecklistText}>
                                {completedSteps}/{totalSteps}
                              </Text>
                            </View>
                          )}
                          <View style={styles.agendaMoveRow}>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Mover ${task.title} a la columna anterior`}
                              disabled={
                                statusIndex === 0 || updateAgendaTask.isPending
                              }
                              style={[
                                styles.agendaMoveButton,
                                statusIndex === 0 && styles.disabledButton,
                              ]}
                              onPress={() =>
                                updateAgendaTask.mutate({
                                  taskId: task.id,
                                  status: moveAgendaStatus(status, -1),
                                })
                              }
                            >
                              <Text style={styles.agendaMoveButtonText}>←</Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Mover ${task.title} a la columna siguiente`}
                              disabled={
                                statusIndex === agendaBoardStatuses.length - 1 ||
                                updateAgendaTask.isPending
                              }
                              style={[
                                styles.agendaMoveButton,
                                statusIndex === agendaBoardStatuses.length - 1 &&
                                  styles.disabledButton,
                              ]}
                              onPress={() =>
                                updateAgendaTask.mutate({
                                  taskId: task.id,
                                  status: moveAgendaStatus(status, 1),
                                })
                              }
                            >
                              <Text style={styles.agendaMoveButtonText}>→</Text>
                            </Pressable>
                          </View>
                        </View>
                      );
                    })
                  ) : (
                    <Text style={styles.agendaColumnEmpty}>Sin tareas</Text>
                  )}
                </View>
              );
            })}
          </ScrollView>
        </View>
      )}
      </ScrollView>
      <Modal
        visible={boardCreateOpen}
        transparent
        animationType="fade"
        onRequestClose={closeBoardCreator}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.eyebrow}>AGENDA</Text>
                <Text style={styles.modalTitle}>Nuevo tablero</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar creación de tablero"
                style={styles.closeButton}
                onPress={closeBoardCreator}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.fieldLabel}>Plantillas rápidas</Text>
            <View style={styles.taskBoardTemplates}>
              {taskBoardTemplates.map((template) => (
                <Pressable
                  key={template.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${template.label}, ${template.cardCount} tarjetas incluidas`}
                  accessibilityState={{ selected: boardTemplate === template.key }}
                  style={[
                    styles.taskBoardTemplateChip,
                    boardTemplate === template.key &&
                      styles.taskBoardTemplateChipActive,
                  ]}
                  onPress={() => {
                    setBoardTemplate(template.key);
                    setBoardName(template.label);
                    setBoardDescription(template.description);
                  }}
                >
                  <Text style={styles.taskBoardTemplateText}>
                    {template.label}
                  </Text>
                  <Text style={styles.taskBoardTemplateCount}>
                    {template.cardCount} tarjetas
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.fieldLabel}>Nombre</Text>
            <TextInput
              autoFocus
              accessibilityLabel="Nombre del tablero"
              style={styles.input}
              placeholder="Ej. Rutina de mañana"
              value={boardName}
              maxLength={80}
              onChangeText={setBoardName}
            />
            <Text style={styles.fieldLabel}>Descripción opcional</Text>
            <TextInput
              accessibilityLabel="Descripción del tablero"
              style={[styles.input, styles.multiline]}
              placeholder="Qué quieres organizar aquí"
              multiline
              value={boardDescription}
              maxLength={240}
              onChangeText={setBoardDescription}
            />
            <View style={styles.modalActions}>
              <AccessibleButton
                label="Cancelar"
                style={styles.secondaryButton}
                textStyle={styles.secondaryButtonText}
                onPress={closeBoardCreator}
              />
              <AccessibleButton
                label={
                  boardTemplate
                    ? `Crear con ${taskBoardTemplates.find((template) => template.key === boardTemplate)?.cardCount ?? 0} tarjetas`
                    : "Crear tablero vacío"
                }
                busy={createBoard.isPending}
                disabled={!boardName.trim()}
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() => createBoard.mutate()}
              />
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!boardAssignmentTask}
        transparent
        animationType="fade"
        onRequestClose={() => setBoardAssignmentTask(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Mover a un tablero</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar selección de tablero"
                style={styles.closeButton}
                onPress={() => setBoardAssignmentTask(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.agendaBoardSubtitle}>
              {boardAssignmentTask?.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              style={styles.taskBoardAssignmentOption}
              disabled={assignBoard.isPending}
              onPress={() =>
                boardAssignmentTask &&
                assignBoard.mutate({
                  taskId: boardAssignmentTask.id,
                  boardId: null,
                })
              }
            >
              <Text style={styles.taskBoardAssignmentText}>Sin tablero</Text>
            </Pressable>
            {boards.map((board) => (
              <Pressable
                key={board.id}
                accessibilityRole="button"
                accessibilityLabel={`Mover a ${board.name}`}
                accessibilityState={{
                  selected: boardAssignmentTask?.boardId === board.id,
                }}
                style={[
                  styles.taskBoardAssignmentOption,
                  boardAssignmentTask?.boardId === board.id &&
                    styles.taskBoardAssignmentOptionActive,
                ]}
                disabled={assignBoard.isPending}
                onPress={() =>
                  boardAssignmentTask &&
                  assignBoard.mutate({
                    taskId: boardAssignmentTask.id,
                    boardId: board.id,
                  })
                }
              >
                <Text style={styles.taskBoardAssignmentText}>{board.name}</Text>
                <Text style={styles.taskBoardChipCount}>{board.taskCount}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}
function newOperationKey(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random()}`;
}

function toDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function DateChoices({
  onChoose,
  presets = [["Hoy", 0], ["Mañana", 1], ["En 7 días", 7]],
}: {
  onChoose: (date: string) => void;
  presets?: readonly (readonly [string, number])[];
}) {
  return (
    <QuickChoices
      label="Elegir fecha"
      options={presets.map(([label]) => label)}
      onChoose={(choice) => {
        const preset = presets.find(([label]) => label === choice);
        if (preset) onChoose(shiftMealDate(toDateKey(new Date()), preset[1]));
      }}
    />
  );
}

type MealItem = {
  id: string;
  title: string;
  mealType: string;
  plannedFor: string;
  recipeId?: string | null;
  servings?: number | null;
  cookedAt?: string | null;
};

type MenuWeekPreviewRow = DraftProduct & {
  required: number;
  available: number;
  pendingLists?: { name: string; toBuy: number; awaitingReceipt: number }[];
};

type MenuWeekPreview = {
  items: MenuWeekPreviewRow[];
  coveredItems?: MenuWeekPreviewRow[];
  mealsWithoutIngredients: number;
  ingredientCount: number;
};

function menuShoppingNote(row: MenuWeekPreviewRow) {
  const amount = (quantity: number) => `${quantity.toLocaleString("es-ES", { maximumFractionDigits: 6 })} ${row.unit}`;
  const lists = (row.pendingLists ?? []).map((list) => {
    const amounts = [
      list.toBuy > 0 ? `${amount(list.toBuy)} por comprar` : "",
      list.awaitingReceipt > 0 ? `${amount(list.awaitingReceipt)} por recibir` : "",
    ].filter(Boolean);
    return `«${list.name}»: ${amounts.join(" · ")}`;
  });
  return [`Menú: ${amount(row.required)} · En inventario: ${amount(row.available)}`, ...lists].join("\n");
}

function skippedMenuMeals(count: number) {
  return count === 1 ? "1 plato sin ingredientes por revisar." : `${count} platos sin ingredientes por revisar.`;
}

type RecipeIngredientItem = {
  id?: string;
  productId?: string | null;
  name: string;
  quantity: number;
  unit: string;
};

type RecipeItem = {
  id: string;
  name: string;
  description?: string | null;
  servings: number;
  preparationMinutes: number;
  kilocaloriesPerServing?: number | null;
  diet?: RecipeDiet | null;
  ingredients: RecipeIngredientItem[];
};

type RecipeIngredientDraft = {
  key: string;
  name: string;
  quantity: string;
  unit: string;
  productId?: string | null;
};
function recipeFacts(recipe: Pick<RecipeItem, "servings" | "preparationMinutes" | "kilocaloriesPerServing" | "diet">) {
  return [
    `${recipe.servings} raciones`, `${recipe.preparationMinutes} min`,
    recipe.kilocaloriesPerServing ? `≈ ${recipe.kilocaloriesPerServing} kcal/ración` : undefined,
    recipe.diet ? recipeDiets[recipe.diet] : undefined,
  ].filter(Boolean).join(" · ");
}

function MealPlanner({
  meals,
  recipes,
  homeId,
  isLoading,
  today,
  onOpenList,
}: {
  meals: MealItem[];
  recipes: RecipeItem[];
  homeId: string;
  isLoading: boolean;
  today: string;
  onOpenList: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [view, setView] = useState<"day" | "week">("day");
  const [section, setSection] = useState<"planner" | "recipes">("planner");
  const [anchorDate, setAnchorDate] = useState(toDateKey(new Date()));
  const [editor, setEditor] = useState<{
    date: string;
    type: MealSlotType;
    entry?: MealItem;
  }>();
  const [mealTitle, setMealTitle] = useState("");
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>();
  const [baseRecipe, setBaseRecipe] = useState<MealTemplate>();
  const [suggestionPlan, setSuggestionPlan] = useState<{ recipe: RecipeItem | MealTemplate; key: string }>();
  const [planNotice, setPlanNotice] = useState<{ day: string; text: string }>();
  const [mealServings, setMealServings] = useState("");
  const [shoppingNotice, setShoppingNotice] = useState<{ recipeId: string; text: string }>();
  const [weekShoppingNotice, setWeekShoppingNotice] = useState<{ weekStart: string; text: string }>();
  const [copyWeek, setCopyWeek] = useState<{ source: string; target: string }>();
  const [showTemplates, setShowTemplates] = useState(false);
  const [weekDraft, setWeekDraft] = useState<{ start: string; key: string; preview: MenuWeekPreview }>();
  const [recipeEditor, setRecipeEditor] = useState<RecipeItem | "new">();
  const [recipeName, setRecipeName] = useState("");
  const [recipeDescription, setRecipeDescription] = useState("");
  const [recipeServings, setRecipeServings] = useState("2");
  const [recipeMinutes, setRecipeMinutes] = useState("30");
  const [recipeCalories, setRecipeCalories] = useState("");
  const [recipeDiet, setRecipeDiet] = useState<RecipeDiet | "">("");
  const [recipeFilter, setRecipeFilter] = useState<RecipeDiet | "all">("all");
  const [recipeBrowse, setRecipeBrowse] = useState<"saved" | "ideas" | "suggestions">();
  const [recipeSearch, setRecipeSearch] = useState("");
  const [recipeIngredients, setRecipeIngredients] = useState<RecipeIngredientDraft[]>([]);
  const inventory = useQuery<ProductItem[]>({
    queryKey: ["products", homeId],
    queryFn: () => request(`/api/homes/${homeId}/products`),
    enabled: !!recipeEditor,
  });
  const suggestions = useQuery<RecipeSuggestion[]>({
    queryKey: ["recipe-suggestions", homeId],
    enabled: section === "recipes" && recipeBrowse === "suggestions",
    queryFn: () => request(`/api/homes/${homeId}/recipes/suggestions`, {
      method: "POST",
      body: JSON.stringify({
        ideas: mealTemplates.map(({ name, servings, ingredients }) => ({ name, servings, ingredients })),
      }),
    }),
  });
  const foodStock = (inventory.data ?? []).filter((item) => item.category === "Alimentación");
  const recentPlates = editor ? meals.filter((meal) => normalizeMealType(meal.mealType) === editor.type).reverse() : [];
  const addStockIngredient = (name: string) => {
    const stockItem = foodStock.find((item) => normalizeShoppingName(item.name) === normalizeShoppingName(name));
    const next = { key: newOperationKey("ingredient"), name, quantity: "1", unit: stockItem?.unit ?? "unidad", productId: stockItem?.id };
    setRecipeIngredients((current) => {
      const emptyIndex = current.findIndex((item) => !item.name.trim());
      return emptyIndex === -1
        ? [...current, next]
        : current.map((item, index) => index === emptyIndex ? { ...next, key: item.key } : item);
    });
  };
  const dates = view === "day" ? [anchorDate] : mealWeekDates(anchorDate);
  const refreshMeals = () => qc.invalidateQueries({ queryKey: ["meals", homeId] });
  const refreshRecipes = () => {
    void qc.invalidateQueries({ queryKey: ["recipe-suggestions", homeId] });
    return qc.invalidateQueries({ queryKey: ["recipes", homeId] });
  };
  const linkedRecipe = recipes.find((recipe) => recipe.id === selectedRecipeId);
  const defaultServings = linkedRecipe?.servings ?? baseRecipe?.servings;
  const hasMealRecipe = !!(selectedRecipeId || baseRecipe);
  const plannedServings = Number(mealServings);
  const validMealServings = !hasMealRecipe || !mealServings.trim() ||
    (Number.isInteger(plannedServings) && plannedServings >= 1 && plannedServings <= 100);
  const persistMeal = (plan: Omit<RecipePlan, "servings"> & {
    title: string; recipeId?: string | null; baseRecipe?: MealTemplate; servings?: number; creationKey?: string;
  }, id?: string) =>
    queueableRequest(homeId, `/api/homes/${homeId}/meals${id ? `/${id}` : ""}`, {
      method: id ? "PATCH" : "POST", body: JSON.stringify(plan),
    });
  const saveMeal = useMutation({
    mutationFn: () => {
      if (!editor) throw new Error("Abre el plato que quieres guardar.");
      return persistMeal({
        title: mealTitle.trim(), mealType: editor.type, plannedFor: editor.date, recipeId: selectedRecipeId ?? null,
        baseRecipe, servings: hasMealRecipe ? plannedServings || defaultServings : undefined,
      }, editor.entry?.id);
    },
    onSuccess: () => {
      setEditor(undefined);
      setMealTitle("");
      setSelectedRecipeId(undefined);
      setBaseRecipe(undefined);
      refreshMeals();
      refreshRecipes();
    },
    onError: (error) =>
      Alert.alert("No se pudo guardar la comida", messageFrom(error)),
  });
  const saveSuggestedMeal = useMutation({
    mutationFn: ({ selection, plan }: { selection: NonNullable<typeof suggestionPlan>; plan: RecipePlan }) => {
      const { recipe, key } = selection;
      return persistMeal({
        ...plan, title: recipe.name, creationKey: key,
        ...("id" in recipe ? { recipeId: recipe.id } : { baseRecipe: recipe }),
      });
    },
    onSuccess: (result, { selection, plan }) => {
      void refreshMeals();
      void refreshRecipes();
      setSuggestionPlan(undefined);
      setAnchorDate(plan.plannedFor);
      setView("day");
      setSection("planner");
      setPlanNotice({
        day: plan.plannedFor,
        text: result?.queued ? "Se añadirá al menú cuando vuelva la conexión." : `«${selection.recipe.name}» se añadió al menú.`,
      });
    },
  });
  const removeMeal = useMutation({
    mutationFn: (mealId: string) =>
      queueableRequest(homeId, `/api/homes/${homeId}/meals/${mealId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      setEditor(undefined);
      setMealTitle("");
      setSelectedRecipeId(undefined);
      refreshMeals();
    },
    onError: (error) =>
      Alert.alert("No se pudo borrar la comida", messageFrom(error)),
  });
  const mealsAt = (date: string, type: MealSlotType) =>
    meals.filter(
      (meal) =>
        meal.plannedFor === date && normalizeMealType(meal.mealType) === type,
    );
  const openSlot = (date: string, type: MealSlotType, entry?: MealItem) => {
    setEditor({ date, type, entry });
    setMealTitle(entry?.title ?? "");
    setSelectedRecipeId(entry?.recipeId ?? undefined);
    setBaseRecipe(entry && !entry.recipeId ? findMealTemplate(entry.title) : undefined);
    setMealServings(entry?.servings?.toString() ?? "");
  };
  const chooseRecipe = (recipe?: RecipeItem) => {
    setBaseRecipe(undefined);
    setSelectedRecipeId(recipe?.id);
    setMealServings("");
    if (recipe) setMealTitle(recipe.name);
  };
  const emptyIngredient = (): RecipeIngredientDraft => ({
    key: newOperationKey("ingredient"),
    name: "",
    quantity: "1",
    unit: "unidad",
  });
  const openRecipe = (recipe?: RecipeItem) => {
    setRecipeEditor(recipe ?? "new");
    setRecipeName(recipe?.name ?? "");
    setRecipeDescription(recipe?.description ?? "");
    setRecipeServings(String(recipe?.servings ?? 2));
    setRecipeMinutes(String(recipe?.preparationMinutes ?? 30));
    setRecipeCalories(recipe?.kilocaloriesPerServing ? String(recipe.kilocaloriesPerServing) : "");
    setRecipeDiet(recipe?.diet ?? "");
    setRecipeIngredients(
      recipe?.ingredients.length
        ? recipe.ingredients.map((ingredient) => ({
            key: ingredient.id ?? newOperationKey("ingredient"),
            name: ingredient.name,
            quantity: String(ingredient.quantity),
            unit: ingredient.unit,
            productId: ingredient.productId,
          }))
        : [emptyIngredient()],
    );
  };
  const closeRecipe = () => setRecipeEditor(undefined);
  const loadBaseRecipe = (name: string) => {
    const template = findMealTemplate(name);
    if (!template) return;
    setRecipeName(template.name);
    setRecipeDescription(template.description);
    setRecipeServings(String(template.servings));
    setRecipeMinutes(String(template.preparationMinutes));
    setRecipeCalories(String(template.kilocaloriesPerServing));
    setRecipeDiet(template.diet);
    setRecipeIngredients(template.ingredients.map((ingredient) => ({
      ...ingredient,
      key: newOperationKey("ingredient"),
      quantity: String(ingredient.quantity),
    })));
  };
  const validIngredients = recipeIngredients.filter(
    (ingredient) => ingredient.name.trim() && ingredient.name.trim().length <= 120 &&
      inventoryNumber(ingredient.quantity) > 0 && inventoryNumber(ingredient.quantity) <= 100_000 &&
      ingredient.unit.trim() && ingredient.unit.trim().length <= 40,
  );
  const recipeValid = !!recipeName.trim() && Number.isInteger(Number(recipeServings)) &&
    Number(recipeServings) >= 1 && Number(recipeServings) <= 100 && !!recipeMinutes.trim() &&
    Number.isInteger(Number(recipeMinutes)) && Number(recipeMinutes) >= 0 && Number(recipeMinutes) <= 2880 &&
    validIngredients.length > 0 && validIngredients.length === recipeIngredients.length &&
    (!recipeCalories.trim() || (Number.isInteger(Number(recipeCalories)) && Number(recipeCalories) >= 1 && Number(recipeCalories) <= 10000));
  const saveRecipe = useMutation({
    mutationFn: () => {
      const current = recipeEditor === "new" ? undefined : recipeEditor;
      return queueableRequest(homeId, `/api/homes/${homeId}/recipes${current ? `/${current.id}` : ""}`, {
        method: current ? "PATCH" : "POST",
        body: JSON.stringify({
          name: recipeName.trim(),
          description: recipeDescription.trim() || null,
          servings: Number(recipeServings),
          preparationMinutes: Number(recipeMinutes),
          kilocaloriesPerServing: recipeCalories.trim() ? Number(recipeCalories) : null,
          diet: recipeDiet,
          ingredients: validIngredients.map((ingredient) => ({
            name: ingredient.name.trim(),
            quantity: inventoryNumber(ingredient.quantity),
            unit: ingredient.unit.trim(),
            productId: ingredient.productId ?? null,
          })),
        }),
      });
    },
    onSuccess: () => { closeRecipe(); refreshRecipes(); },
    onError: (error) => Alert.alert("No se pudo guardar la receta", messageFrom(error)),
  });
  const removeRecipe = useMutation({
    mutationFn: (recipeId: string) => queueableRequest(homeId, `/api/homes/${homeId}/recipes/${recipeId}`, { method: "DELETE" }),
    onSuccess: () => { closeRecipe(); refreshRecipes(); refreshMeals(); },
    onError: (error) => Alert.alert("No se pudo borrar la receta", messageFrom(error)),
  });
  const addRecipeToShopping = useMutation({
    mutationFn: (recipeId: string) =>
      request(`/api/homes/${homeId}/recipes/${recipeId}/shopping-list`, {
        method: "POST",
      }),
    onSuccess: (result: { added: number; updated: number; alreadyAvailable: number }, recipeId) => {
      qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      const changes = result.added + result.updated;
      setShoppingNotice({ recipeId, text: changes
        ? `${changes} ${changes === 1 ? "ingrediente actualizado" : "ingredientes actualizados"} en «Ingredientes del menú».`
        : "Ya tienes los ingredientes en el inventario o en la lista de compra." });
    },
    onError: (error, recipeId) =>
      setShoppingNotice({ recipeId, text: `No se pudo preparar la compra. ${messageFrom(error)}` }),
  });
  const shoppingStatus = (recipeId: string) => shoppingNotice?.recipeId === recipeId && (
    <Text accessibilityLiveRegion="polite" style={styles.recipeMealPreviewText}>{shoppingNotice.text}</Text>
  );
  const copyMealWeek = useMutation({
    mutationFn: ({ source, target }: { source: string; target: string }): Promise<{ copied: number; alreadyCopied: number }> =>
      request(`/api/homes/${homeId}/meals/copy-week`, {
        method: "POST", body: JSON.stringify({ sourceWeek: source, targetWeek: target }),
      }),
    onSuccess: (result, { target }) => {
      void refreshMeals();
      setAnchorDate(target);
      setCopyWeek(undefined);
      const text = result.copied > 0
        ? (result.copied === 1 ? "Se copió 1 plato." : `Se copiaron ${result.copied} platos.`)
        : result.alreadyCopied > 0 ? "Los platos de origen ya estaban copiados." : "La semana de origen está vacía.";
      setWeekShoppingNotice({ weekStart: target, text });
    },
  });
  const previewWeekShopping = useMutation({
    mutationFn: (weekStart: string): Promise<MenuWeekPreview> => request(
      `/api/homes/${homeId}/shopping-lists/menu-week-preview?weekStart=${encodeURIComponent(weekStart)}`,
    ),
    onSuccess: (preview, weekStart) => {
      if (preview.items.length || preview.coveredItems?.length) {
        saveWeekShopping.reset();
        setWeekDraft({ start: weekStart, key: newOperationKey("menu-shopping"), preview });
      } else {
        setWeekDraft(undefined);
        const text = preview.ingredientCount
          ? "El inventario cubre todos los ingredientes vinculados."
          : "Vincula recetas con ingredientes a los platos de la semana para preparar la compra.";
        const skipped = preview.mealsWithoutIngredients;
        setWeekShoppingNotice({ weekStart, text: skipped ? `${text} ${skippedMenuMeals(skipped)}` : text });
      }
    },
    onError: (error, weekStart) =>
      setWeekShoppingNotice({ weekStart, text: `No se pudo preparar la compra. ${messageFrom(error)}` }),
  });
  const saveWeekShopping = useMutation({
    mutationFn: ({ draft, name, items }: { draft: NonNullable<typeof weekDraft>; name: string; items: DraftRows }): Promise<{ id: string }> => {
      const expected = new Map(draft.preview.items.map((row) => [row.id, row.quantity]));
      return request(`/api/homes/${homeId}/shopping-lists/menu-week-draft`, {
        method: "POST",
        body: JSON.stringify({
          weekStart: draft.start, idempotencyKey: draft.key, name,
          items: items.map((item) => ({ ...item, expectedQuantity: expected.get(item.id) })),
        }),
      });
    },
    onSuccess: ({ id }) => {
      setWeekDraft(undefined);
      void qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      onOpenList(id);
    },
  });
  const movePeriod = (direction: -1 | 1) =>
    setAnchorDate((current) =>
      shiftMealDate(current, direction * (view === "day" ? 1 : 7)),
    );
  const slotStyle = (type: MealSlotType) =>
    type === "Breakfast"
      ? styles.mealSlotBreakfast
      : type === "Lunch"
        ? styles.mealSlotLunch
        : type === "Snack"
          ? styles.mealSlotSnack
          : styles.mealSlotDinner;
  const slotIcon = (type: MealSlotType) =>
    type === "Breakfast" ? "☀" : type === "Lunch" ? "◐" : type === "Snack" ? "◇" : "☾";
  const slotIconStyle = (type: MealSlotType) =>
    type === "Breakfast"
      ? styles.mealSlotIconBreakfast
      : type === "Lunch"
        ? styles.mealSlotIconLunch
        : type === "Snack"
          ? styles.mealSlotIconSnack
          : styles.mealSlotIconDinner;
  const renderSlot = (date: string, type: MealSlotType, label: string) => {
    const entries = mealsAt(date, type);
    return (
      <View
        key={`${date}-${type}`}
        style={[
          styles.mealSlotCard,
          slotStyle(type),
          view === "week" && styles.mealSlotCardWeek,
        ]}
      >
        <View style={styles.mealSlotHeader}>
          <View style={styles.mealSlotIdentity}>
            <View style={[styles.mealSlotIcon, slotIconStyle(type)]}>
              <Text style={styles.mealSlotIconText}>{slotIcon(type)}</Text>
            </View>
            <Text style={styles.mealSlotLabel}>{label}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={`Añadir plato a ${label}`} onPress={() => openSlot(date, type)}>
            <Text style={styles.mealSlotAction}>{view === "week" ? "＋" : "＋ Añadir"}</Text>
          </Pressable>
        </View>
        {entries.length ? entries.map((entry) => (
          <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={`Editar ${entry.title}`} style={styles.mealDishRow} onPress={() => openSlot(date, type, entry)}>
            <View style={{ flex: 1 }}>
              <Text style={styles.mealSlotTitle} numberOfLines={2}>{entry.title}</Text>
              {entry.cookedAt ? <Text style={styles.mealDishRecipe}>Cocinado</Text>
                : entry.recipeId ? <Text style={styles.mealDishRecipe}>{(() => {
                const count = entry.servings ?? recipes.find((recipe) => recipe.id === entry.recipeId)?.servings;
                return count ? `${count} ${count === 1 ? "ración" : "raciones"}` : "Con receta";
              })()}</Text>
                : findMealTemplate(entry.title) ? <Text style={styles.mealDishRecipe}>Receta base disponible</Text> : null}
            </View>
            <Text style={styles.mealDishChevron}>›</Text>
          </Pressable>
        )) : <Text style={styles.mealSlotPlaceholder}>Sin platos planificados</Text>}
      </View>
    );
  };
  const browseMode = recipeBrowse ?? (recipes.length ? "saved" : "ideas");
  const searchRecipe = (recipe: Pick<RecipeItem, "name" | "ingredients" | "diet">) =>
    (recipeFilter === "all" || recipe.diet === recipeFilter) &&
    normalizeShoppingName([recipe.name, ...recipe.ingredients.map((ingredient) => ingredient.name)].join(" "))
      .includes(normalizeShoppingName(recipeSearch));
  const visibleRecipes = recipes.filter(searchRecipe);
  const visibleIdeas = mealTemplates.filter(searchRecipe);
  const recipeById = new Map(visibleRecipes.map((recipe) => [recipe.id, recipe]));
  const ideaByName = new Map(visibleIdeas.map((recipe) => [recipe.name, recipe]));
  const recipeForSuggestion = (suggestion: RecipeSuggestion) =>
    suggestion.recipeId ? recipeById.get(suggestion.recipeId) : ideaByName.get(suggestion.name);
  const suggestedCards = (suggestions.data ?? []).flatMap((suggestion) => {
    const recipe = recipeForSuggestion(suggestion);
    if (!recipe) return [];
    return [{ ...suggestion, details: recipeFacts(recipe) }];
  });
  if (isLoading) return <ActivityIndicator />;
  const periodLabel =
    view === "day"
      ? new Date(`${anchorDate}T12:00:00`).toLocaleDateString("es-ES", {
          weekday: "long",
          day: "numeric",
          month: "long",
        })
      : mealWeekLabel(dates[0]);
  const plannedDishCount = meals.filter((meal) => dates.includes(meal.plannedFor)).length;
  const selectedMode = section === "recipes" ? "recipes" : view;
  return (
    <>
      <ScrollView contentContainerStyle={styles.mealPlannerScroll}>
        <View style={styles.mealOverviewHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.eyebrow}>MENÚ DEL HOGAR</Text>
            <Text style={styles.mealOverviewTitle}>{section === "recipes" ? "Libro de recetas" : view === "week" ? "Plan semanal" : anchorDate === toDateKey(new Date()) ? "Plan de hoy" : "Menú del día"}</Text>
            <Text style={styles.mealOverviewSubtitle}>{section === "recipes" ? `${recipes.length} ${recipes.length === 1 ? "receta guardada" : "recetas guardadas"}` : `${plannedDishCount} ${plannedDishCount === 1 ? "plato planificado" : "platos planificados"}`}</Text>
          </View>
          <View style={styles.mealOverviewMark}><Text style={styles.mealOverviewMarkText}>{section === "recipes" ? "▤" : "◒"}</Text></View>
        </View>
        <View style={styles.mealModeSelector} accessibilityRole="tablist">
          {([['day', 'Día'], ['week', 'Semana'], ['recipes', 'Recetas']] as const).map(([mode, label]) => (
            <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: selectedMode === mode }} style={[styles.mealModeButton, selectedMode === mode && styles.mealModeButtonActive]} onPress={() => { if (mode === "recipes") setSection("recipes"); else { setSection("planner"); setView(mode); } }}>
              <Text style={[styles.mealModeButtonText, selectedMode === mode && styles.mealModeButtonTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {section === "recipes" ? (
          <View style={styles.recipeBook}>
            <View style={styles.recipeBookHeader}>
              <Text style={styles.recipeBookTitle} accessibilityRole="header">Recetario</Text>
              <AccessibleButton label="Nueva receta" style={styles.button} textStyle={styles.buttonText} onPress={() => openRecipe()} />
            </View>
            <PanelFilters label="Origen de las recetas" value={browseMode} onChange={(mode) => { setRecipeBrowse(mode); setRecipeFilter("all"); setRecipeSearch(""); }}
              options={[["saved", "Mis recetas"], ["ideas", "Ideas para cocinar"], ["suggestions", "Con lo que tienes"]]} />
            <PanelFilters label="Tipo de receta" value={recipeFilter} onChange={setRecipeFilter}
              options={[["all", "Todas"], ["Vegan", "Veganas"], ["Vegetarian", "Vegetarianas"], ["Fish", "Pescado"], ["Meat", "Carne"]]} />
            <TextInput accessibilityLabel="Buscar por receta o ingrediente" placeholder="Buscar por receta o ingrediente…" style={styles.input}
              value={recipeSearch} onChangeText={setRecipeSearch} />
            {browseMode === "suggestions" ? (
              <RecipeSuggestionList cards={suggestedCards} loading={suggestions.isPending} refreshing={suggestions.isFetching}
                error={suggestions.error ? messageFrom(suggestions.error) : undefined}
                filtered={recipeFilter !== "all" || !!recipeSearch.trim()} onRefresh={() => void suggestions.refetch()}
                onOpen={(suggestion) => {
                  if (suggestion.recipeId) {
                    const recipe = recipeById.get(suggestion.recipeId);
                    if (recipe) openRecipe(recipe);
                  } else {
                    openRecipe();
                    loadBaseRecipe(suggestion.name);
                  }
                }}
                onPlan={(suggestion) => {
                  const recipe = recipeForSuggestion(suggestion);
                  if (recipe) {
                    saveSuggestedMeal.reset();
                    setSuggestionPlan({ recipe, key: newOperationKey("suggested-meal") });
                  }
                }} />
            ) : browseMode === "ideas" ? (
              <>
                <Text style={styles.recipeBookHint}>Las kcal son estimadas por ración. Puedes editar ingredientes y cantidades al guardar una idea.</Text>
                <View style={styles.recipeGrid}>{visibleIdeas.map((recipe) => (
                  <Pressable key={recipe.name} accessibilityRole="button" accessibilityLabel={`Ver receta base ${recipe.name}`}
                    style={styles.recipeCard} onPress={() => { openRecipe(); loadBaseRecipe(recipe.name); }}>
                    <View style={styles.recipeCardTop}><Text style={styles.recipeCardTitle}>{recipe.name}</Text><Text style={styles.recipeCardArrow}>›</Text></View>
                    <Text style={styles.recipeCardMeta}>{recipeFacts(recipe)}</Text>
                    <Text style={styles.recipeIngredientPreview} numberOfLines={2}>{recipe.ingredients.map((ingredient) => ingredient.name).join(" · ")}</Text>
                  </Pressable>
                ))}</View>
                {!visibleIdeas.length && <Text style={styles.panelMeta}>No hay recetas base con esos filtros.</Text>}
              </>
            ) : visibleRecipes.length ? <View style={styles.recipeGrid}>{visibleRecipes.map((recipe) => (
              <View key={recipe.id} style={styles.recipeCard}>
                <Pressable accessibilityRole="button" accessibilityLabel={`Abrir receta ${recipe.name}`} onPress={() => openRecipe(recipe)}>
                <View style={styles.recipeCardTop}><Text style={styles.recipeCardTitle}>{recipe.name}</Text><Text style={styles.recipeCardArrow}>›</Text></View>
                <Text style={styles.recipeCardMeta}>{recipeFacts(recipe)}</Text>
                <Text style={styles.recipeIngredientPreview} numberOfLines={3}>{recipe.ingredients.length ? recipe.ingredients.map((ingredient) => `${ingredient.quantity} ${ingredient.unit} ${ingredient.name}`).join(" · ") : "Sin ingredientes todavía"}</Text>
                </Pressable>
                {!!recipe.ingredients.length && <Pressable accessibilityRole="button" accessibilityLabel={`Añadir ingredientes de ${recipe.name} a Compras`} style={styles.recipeShoppingButton} disabled={addRecipeToShopping.isPending} onPress={() => addRecipeToShopping.mutate(recipe.id)}><Text style={styles.recipeShoppingButtonText}>＋ Añadir ingredientes a Compras</Text></Pressable>}
                {shoppingStatus(recipe.id)}
              </View>
            ))}</View> : <View style={styles.recipeEmpty}><Text style={styles.emptyTitle}>{recipes.length ? "No hay recetas con esos filtros" : "Aún no tienes recetas guardadas"}</Text></View>}
          </View>
        ) : <>
        <View style={styles.mealPeriodHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={view === "day" ? "Día anterior" : "Semana anterior"}
            style={styles.monthButton}
            onPress={() => movePeriod(-1)}
          >
            <Text style={styles.monthButtonText}>‹</Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.mealPeriodTitle}>{periodLabel}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Volver a hoy"
              onPress={() => setAnchorDate(toDateKey(new Date()))}
            >
              <Text style={styles.mealTodayLink}>Hoy</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={view === "day" ? "Día siguiente" : "Semana siguiente"}
            style={styles.monthButton}
            onPress={() => movePeriod(1)}
          >
            <Text style={styles.monthButtonText}>›</Text>
          </Pressable>
        </View>
        {view === "day" && planNotice?.day === anchorDate &&
          <Text accessibilityLiveRegion="polite" style={styles.weekShoppingNotice}>{planNotice.text}</Text>}
        {view === "week" && (
          <View style={styles.weekShoppingToolbar}>
            <View style={styles.weekActionButtons}>
            <AccessibleButton
              label="Plantillas"
              style={styles.secondaryButton}
              textStyle={styles.secondaryButtonText}
              onPress={() => setShowTemplates(true)}
            />
            <AccessibleButton
              label="Copiar semana"
              disabled={!plannedDishCount || previewWeekShopping.isPending}
              style={styles.secondaryButton}
              textStyle={styles.secondaryButtonText}
              onPress={() => {
                copyMealWeek.reset();
                setCopyWeek({ source: dates[0], target: shiftMealDate(dates[0], 7) });
              }}
            />
            <AccessibleButton
              label="Revisar faltantes"
              busy={previewWeekShopping.isPending}
              disabled={!plannedDishCount}
              style={styles.button}
              textStyle={styles.buttonText}
              onPress={() => {
                setWeekShoppingNotice(undefined);
                previewWeekShopping.mutate(dates[0]);
              }}
            />
            </View>
            {weekShoppingNotice?.weekStart === dates[0] && (
              <Text accessibilityLiveRegion="polite" style={styles.weekShoppingNotice}>{weekShoppingNotice.text}</Text>
            )}
          </View>
        )}
        {view === "day" ? (
          <View style={styles.mealDailyGrid}>
            {mealSlots.map((slot) =>
              renderSlot(anchorDate, slot.type, slot.label),
            )}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.mealWeekGrid}
          >
            {dates.map((date) => (
              <View
                key={date}
                style={[
                  styles.mealDayColumn,
                  date === toDateKey(new Date()) && styles.mealDayColumnToday,
                ]}
              >
                <Text style={styles.mealDayName}>
                  {new Date(`${date}T12:00:00`).toLocaleDateString("es-ES", {
                    weekday: "short",
                  })}
                </Text>
                <Text style={styles.mealDayDate}>
                  {new Date(`${date}T12:00:00`).toLocaleDateString("es-ES", {
                    day: "numeric",
                    month: "short",
                  })}
                </Text>
                {mealSlots.map((slot) =>
                  renderSlot(date, slot.type, slot.label),
                )}
              </View>
            ))}
          </ScrollView>
        )}
        </>}
      </ScrollView>
      {suggestionPlan && <PlanRecipeDialog key={suggestionPlan.key} name={suggestionPlan.recipe.name} today={today}
        initialServings={suggestionPlan.recipe.servings}
        initialType={mealSlots.find((slot) => mealTemplateNames(slot.type).includes(suggestionPlan.recipe.name))?.type ?? "Lunch"}
        meals={meals} busy={saveSuggestedMeal.isPending}
        error={saveSuggestedMeal.error ? messageFrom(saveSuggestedMeal.error) : undefined}
        onClose={() => setSuggestionPlan(undefined)}
        onSave={(plan) => saveSuggestedMeal.mutate({ selection: suggestionPlan, plan })} />}
      {showTemplates && <MealTemplateDialog
        homeId={homeId} weekStart={dates[0]} dishCount={plannedDishCount}
        newKey={() => newOperationKey("meal-template")}
        load={() => request(`/api/homes/${homeId}/meal-templates`)}
        save={(name, key) => request(`/api/homes/${homeId}/meal-templates`, {
          method: "POST", body: JSON.stringify({ name, weekStart: dates[0], idempotencyKey: key }),
        })}
        apply={(templateId, target, entryIds) => request(`/api/homes/${homeId}/meals/apply-template`, {
          method: "POST", body: JSON.stringify({ templateId, weekStart: target, entryIds }),
        })}
        onApplied={(target, result) => {
          void refreshMeals();
          setAnchorDate(target);
          setShowTemplates(false);
          const text = result.added > 0
            ? (result.added === 1 ? "Se añadió 1 plato de la plantilla." : `Se añadieron ${result.added} platos de la plantilla.`)
            : "Los platos seleccionados ya estaban en esta semana.";
          setWeekShoppingNotice({ weekStart: target, text });
        }}
        onClose={() => setShowTemplates(false)} />}
      {copyWeek && (
        <Modal visible transparent animationType="fade" onRequestClose={() => {
          if (!copyMealWeek.isPending) setCopyWeek(undefined);
        }}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle} accessibilityRole="header">Copiar semana</Text>
              <Text style={styles.panelMeta}>Origen · {mealWeekLabel(copyWeek.source)}</Text>
              <Text style={styles.fieldLabel}>Semana de destino</Text>
              <View style={styles.mealPeriodHeader}>
                <Pressable accessibilityRole="button" accessibilityLabel="Semana de destino anterior"
                  style={styles.monthButton} disabled={copyMealWeek.isPending}
                  onPress={() => setCopyWeek({ ...copyWeek, target: shiftMealDate(copyWeek.target, -7) })}>
                  <Text style={styles.monthButtonText}>‹</Text>
                </Pressable>
                <Text accessibilityLiveRegion="polite" style={styles.mealPeriodTitle}>
                  {mealWeekLabel(copyWeek.target)} {copyWeek.target.slice(0, 4)}
                </Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Semana de destino siguiente"
                  style={styles.monthButton} disabled={copyMealWeek.isPending}
                  onPress={() => setCopyWeek({ ...copyWeek, target: shiftMealDate(copyWeek.target, 7) })}>
                  <Text style={styles.monthButtonText}>›</Text>
                </Pressable>
              </View>
              <Text style={styles.panelMeta}>{copyWeek.source === copyWeek.target
                ? "Elige una semana distinta de la de origen."
                : "Los platos copiados se añaden a los que ya hay en la semana de destino."}</Text>
              {copyMealWeek.error && <Text accessibilityLiveRegion="polite" style={styles.weekShoppingNotice}>{messageFrom(copyMealWeek.error)}</Text>}
              <View style={styles.modalActions}>
                <AccessibleButton label="Cancelar" disabled={copyMealWeek.isPending} style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText} onPress={() => setCopyWeek(undefined)} />
                <AccessibleButton label="Copiar platos" busy={copyMealWeek.isPending} disabled={copyWeek.source === copyWeek.target}
                  style={styles.button} textStyle={styles.buttonText} onPress={() => copyMealWeek.mutate(copyWeek)} />
              </View>
            </View>
          </View>
        </Modal>
      )}
      {weekDraft && (
        <ShoppingDraft key={weekDraft.key} title="Compra del menú" name={`Compra · ${mealWeekLabel(weekDraft.start)}`}
          hint={[
            weekDraft.preview.items.length
              ? "Las cantidades ya tienen en cuenta el inventario y las listas pendientes. Puedes ajustarlas antes de guardar."
              : "El inventario y las listas pendientes cubren los ingredientes del menú.",
            weekDraft.preview.mealsWithoutIngredients ? skippedMenuMeals(weekDraft.preview.mealsWithoutIngredients) : "",
          ].filter(Boolean).join(" ")}
          rows={weekDraft.preview.items.map((row) => ({ ...row, note: menuShoppingNote(row) }))}
          coveredRows={weekDraft.preview.coveredItems?.map((row) => ({ ...row, note: menuShoppingNote(row) }))}
          busy={saveWeekShopping.isPending || previewWeekShopping.isPending}
          error={previewWeekShopping.error || saveWeekShopping.error ? messageFrom(previewWeekShopping.error ?? saveWeekShopping.error) : undefined}
          onRefresh={() => previewWeekShopping.mutate(weekDraft.start)}
          onClose={() => setWeekDraft(undefined)} onSave={(name, items) => saveWeekShopping.mutate({ draft: weekDraft, name, items })} />
      )}
      <Modal
        visible={!!editor}
        transparent
        animationType="fade"
        onRequestClose={() => setEditor(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.eyebrow}>MENÚ</Text>
                <Text style={styles.modalTitle}>
                  {mealSlots.find((slot) => slot.type === editor?.type)?.label}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar planificación de comida"
                style={styles.closeButton}
                onPress={() => setEditor(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.mealEditorDate}>
              {editor
                ? new Date(`${editor.date}T12:00:00`).toLocaleDateString(
                    "es-ES",
                    { weekday: "long", day: "numeric", month: "long" },
                  )
                : ""}
            </Text>
            <ScrollView contentContainerStyle={styles.panelEditor} keyboardShouldPersistTaps="handled">
            {editor && (
              <QuickChoices
                label="Platos habituales y anteriores"
                options={[
                  ...recentPlates.map((meal) => meal.title),
                  ...mealTemplateNames(editor.type),
                ]}
                onChoose={(name) => {
                  const previous = recentPlates.find((meal) => meal.title === name);
                  setMealTitle(name);
                  const linked = recipes.find((recipe) => recipe.id === previous?.recipeId) ??
                    recipes.find((recipe) => recipe.ingredients.length && normalizeShoppingName(recipe.name) === normalizeShoppingName(name));
                  setSelectedRecipeId(linked?.id);
                  setBaseRecipe(linked ? undefined : findMealTemplate(name));
                  setMealServings(previous?.servings?.toString() ?? "");
                }}
              />
            )}
            <Text style={styles.fieldLabel}>Plato o comida</Text>
            <TextInput
              accessibilityLabel="Nombre del plato o comida"
              style={styles.input}
              placeholder="Ej. Tostadas con fruta"
              value={mealTitle}
              maxLength={120}
              onChangeText={setMealTitle}
            />
            <Text style={styles.fieldLabel}>Vincular una receta (opcional)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recipePicker}>
              <Pressable accessibilityRole="button" style={[styles.recipePickerChip, !selectedRecipeId && !baseRecipe && styles.recipePickerChipActive]} onPress={() => chooseRecipe()}><Text style={styles.recipePickerText}>Sin receta</Text></Pressable>
              {recipes.map((recipe) => <Pressable key={recipe.id} accessibilityRole="button" accessibilityLabel={`Usar receta ${recipe.name}`} style={[styles.recipePickerChip, selectedRecipeId === recipe.id && styles.recipePickerChipActive]} onPress={() => chooseRecipe(recipe)}><Text style={styles.recipePickerText}>{recipe.name}</Text></Pressable>)}
            </ScrollView>
            {hasMealRecipe && (
              <>
                <Text style={styles.fieldLabel}>Raciones para este plato</Text>
                <QuickChoices label="Elegir raciones para este plato" options={["1", "2", "3", "4", "6", "8"]}
                  value={mealServings || defaultServings?.toString()} onChoose={setMealServings} />
                <TextInput accessibilityLabel="Raciones para este plato" style={styles.input} keyboardType="number-pad"
                  placeholder={defaultServings?.toString() ?? "De 1 a 100"} maxLength={3}
                  value={mealServings} onChangeText={setMealServings} />
                {!validMealServings && <Text style={styles.panelMeta}>Introduce un número entero del 1 al 100.</Text>}
              </>
            )}
            {baseRecipe && (
              <View style={styles.recipeMealPreview}>
                <Text style={styles.recipeMealPreviewTitle}>Receta base · {recipeFacts(baseRecipe)}</Text>
                <Text style={styles.recipeMealPreviewText}>{baseRecipe.ingredients.map((ingredient) => `${ingredient.quantity} ${ingredient.unit} ${ingredient.name}`).join(" · ")}</Text>
                <Text style={styles.recipeMealPreviewText}>Al guardar, se vincula al plato y queda en tu recetario.</Text>
              </View>
            )}
            {selectedRecipeId ? (() => { const recipe = recipes.find((item) => item.id === selectedRecipeId); return recipe ? <View style={styles.recipeMealPreview}><Text style={styles.recipeMealPreviewTitle}>{recipeFacts(recipe)}</Text><Text style={styles.recipeMealPreviewText}>{recipe.ingredients.map((ingredient) => `${ingredient.quantity} ${ingredient.unit} ${ingredient.name}`).join(" · ") || "Sin ingredientes"}</Text>{!!recipe.ingredients.length && <Pressable accessibilityRole="button" style={styles.recipeShoppingButton} disabled={addRecipeToShopping.isPending} onPress={() => addRecipeToShopping.mutate(recipe.id)}><Text style={styles.recipeShoppingButtonText}>＋ Pasar ingredientes a Compras</Text></Pressable>}</View> : null; })() : null}
            {!!selectedRecipeId && shoppingStatus(selectedRecipeId)}
            </ScrollView>
            <View style={styles.modalActions}>
              {editor?.entry ? (
                <AccessibleButton
                  label="Eliminar"
                  busy={removeMeal.isPending}
                  style={styles.mealDeleteButton}
                  textStyle={styles.dangerButtonText}
                  onPress={() =>
                    editor.entry && removeMeal.mutate(editor.entry.id)
                  }
                />
              ) : (
                <AccessibleButton
                  label="Cancelar"
                  style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText}
                  onPress={() => setEditor(undefined)}
                />
              )}
              <AccessibleButton
                label="Guardar"
                busy={saveMeal.isPending}
                disabled={!mealTitle.trim() || !validMealServings}
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() => saveMeal.mutate()}
              />
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={!!recipeEditor} transparent animationType="fade" onRequestClose={closeRecipe}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.recipeModalCard]}>
            <View style={styles.modalHeader}><View><Text style={styles.eyebrow}>RECETARIO</Text><Text style={styles.modalTitle}>{recipeEditor === "new" ? "Nueva receta" : "Editar receta"}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Cerrar receta" style={styles.closeButton} onPress={closeRecipe}><Text style={styles.closeButtonText}>×</Text></Pressable></View>
            <ScrollView contentContainerStyle={styles.recipeForm} keyboardShouldPersistTaps="handled">
              {recipeEditor === "new" && <QuickChoices label="Empezar con una receta base" options={mealTemplates.map((template) => template.name)} onChoose={loadBaseRecipe} />}
              <Text style={styles.fieldLabel}>Nombre</Text><TextInput accessibilityLabel="Nombre de la receta" style={styles.input} placeholder="Ej. Lasaña de verduras" value={recipeName} maxLength={120} onChangeText={setRecipeName} />
              <View style={styles.recipeNumbersRow}><View style={{ flex: 1 }}><Text style={styles.fieldLabel}>Raciones</Text><TextInput accessibilityLabel="Raciones" style={styles.input} keyboardType="number-pad" value={recipeServings} onChangeText={setRecipeServings} /></View><View style={{ flex: 1 }}><Text style={styles.fieldLabel}>Minutos</Text><TextInput accessibilityLabel="Tiempo de preparación" style={styles.input} keyboardType="number-pad" value={recipeMinutes} onChangeText={setRecipeMinutes} /></View></View>
              <Text style={styles.fieldLabel}>Kcal estimadas por ración</Text>
              <TextInput accessibilityLabel="Kcal estimadas por ración" style={styles.input} keyboardType="number-pad"
                placeholder="Opcional" value={recipeCalories} onChangeText={setRecipeCalories} maxLength={5} />
              <QuickChoices label={recipeDiet ? `Tipo de receta · ${recipeDiets[recipeDiet]}` : "Elegir tipo de receta"}
                options={["Sin clasificar", ...Object.values(recipeDiets)]}
                onChoose={(label) => setRecipeDiet((Object.keys(recipeDiets) as RecipeDiet[]).find((diet) => recipeDiets[diet] === label) ?? "")} />
              <QuickChoices label="Ajustar raciones y cantidades" options={["1", "2", "3", "4", "6", "8"]} value={recipeServings}
                onChoose={(servings) => {
                  const previous = Number(recipeServings);
                  if (Number.isInteger(previous) && previous > 0) setRecipeIngredients((current) => current.map((item) => {
                    const quantity = inventoryNumber(item.quantity);
                    return quantity > 0 ? { ...item, quantity: String(Number((quantity * Number(servings) / previous).toPrecision(8))) } : item;
                  }));
                  setRecipeServings(servings);
                }} />
              <View style={styles.recipeIngredientHeader}><Text style={styles.recipeFormTitle}>Ingredientes</Text><Pressable accessibilityRole="button" accessibilityLabel="Añadir ingrediente" onPress={() => setRecipeIngredients((current) => [...current, emptyIngredient()])}><Text style={styles.mealSlotAction}>＋ Ingrediente</Text></Pressable></View>
              <QuickChoices
                label="Añadir desde despensa e inventario"
                options={[...foodStock.map((item) => item.name), ...pantryIngredients]}
                onChoose={addStockIngredient}
              />
              {recipeIngredients.map((ingredient, index) => {
                const update = (changes: Partial<RecipeIngredientDraft>) => {
                  setRecipeIngredients((current) => current.map((item) => item.key === ingredient.key ? { ...item, ...changes } : item));
                };
                return (
                  <View key={ingredient.key} style={styles.panelEditor}>
                    <View style={styles.recipeIngredientRow}>
                      <TextInput accessibilityLabel={`Ingrediente ${index + 1}`} style={[styles.input, styles.recipeIngredientName]}
                        placeholder="Ingrediente" value={ingredient.name} onChangeText={(name) => update({ name, productId: null })} />
                      <TextInput accessibilityLabel={`Cantidad del ingrediente ${index + 1}`} style={[styles.input, styles.recipeQuantityInput]}
                        keyboardType="decimal-pad" placeholder="1" value={ingredient.quantity} onChangeText={(quantity) => update({ quantity })} />
                      <TextInput accessibilityLabel={`Unidad del ingrediente ${index + 1}`} style={[styles.input, styles.recipeUnitInput]}
                        placeholder="g" value={ingredient.unit} onChangeText={(unit) => update({ unit, productId: null })} />
                      <Pressable accessibilityRole="button" accessibilityLabel={`Eliminar ingrediente ${index + 1}`} style={styles.recipeIngredientRemove}
                        onPress={() => setRecipeIngredients((current) => current.filter((item) => item.key !== ingredient.key))}>
                        <Text style={styles.dangerButtonText}>×</Text>
                      </Pressable>
                    </View>
                    <QuickChoices label={`Elegir unidad del ingrediente ${index + 1}`} options={commonUnits} value={ingredient.unit}
                      onChoose={(unit) => update({ unit, productId: null })} />
                  </View>
                );
              })}
              <Text style={styles.fieldLabel}>Preparación</Text><TextInput accessibilityLabel="Preparación de la receta" style={[styles.input, styles.recipeDescriptionInput]} multiline placeholder="Escribe los pasos de la receta…" value={recipeDescription} maxLength={4000} onChangeText={setRecipeDescription} />
            </ScrollView>
            <View style={styles.modalActions}>{recipeEditor !== "new" ? <AccessibleButton label="Eliminar" busy={removeRecipe.isPending} style={styles.mealDeleteButton} textStyle={styles.dangerButtonText} onPress={() => recipeEditor && removeRecipe.mutate(recipeEditor.id)} /> : <AccessibleButton label="Cancelar" style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={closeRecipe} />}<AccessibleButton label="Guardar receta" busy={saveRecipe.isPending} disabled={!recipeValid} style={styles.button} textStyle={styles.buttonText} onPress={() => saveRecipe.mutate()} /></View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function TaskBoard({
  tasks,
  members,
  homeId,
  isLoading,
}: {
  tasks: TaskItem[];
  members: Member[];
  homeId: string;
  isLoading: boolean;
}) {
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const [statusFilter, setStatusFilter] = useState<"All" | "Pending" | "InProgress" | "Postponed" | "Completed">("All");
  const [expandedTask, setExpandedTask] = useState<string>();
  const [checklistDrafts, setChecklistDrafts] = useState<
    Record<string, string>
  >({});
  const [checklistTask, setChecklistTask] = useState<string>();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["tasks", homeId] });
    qc.invalidateQueries({ queryKey: ["agenda-tasks", homeId] });
  };
  const updateTask = useMutation({
    mutationFn: async ({
      taskId,
      status,
    }: {
      taskId: string;
      status: string;
    }) => {
      const pending =
        status === "Completed"
          ? ((await request(
              `/api/homes/${homeId}/reminders`,
            )) as ReminderItem[])
          : [];
      const result = await queueableRequest(
        homeId,
        `/api/homes/${homeId}/tasks/${taskId}`,
        { method: "PATCH", body: JSON.stringify({ status }) },
      );
      await Promise.all(
        pending
          .filter(
            (reminder) =>
              reminder.targetType === "Task" &&
              reminder.targetId === taskId &&
              !reminder.sentAt,
          )
          .map((reminder) => cancelLocalReminder(reminder.id)),
      );
      return result;
    },
    onSuccess: refresh,
  });
  const toggleItem = useMutation({
    mutationFn: ({
      taskId,
      itemId,
      isCompleted,
    }: {
      taskId: string;
      itemId: string;
      isCompleted: boolean;
    }) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/tasks/${taskId}/checklist/${itemId}`,
        { method: "PATCH", body: JSON.stringify({ isCompleted }) },
      ),
    onSuccess: refresh,
  });
  const addItem = useMutation({
    mutationFn: ({ taskId, title }: { taskId: string; title: string }) =>
      request(`/api/homes/${homeId}/tasks/${taskId}/checklist`, {
        method: "POST",
        body: JSON.stringify({ title }),
      }),
    onSuccess: (_, variables) => {
      setChecklistDrafts((current) => ({ ...current, [variables.taskId]: "" }));
      setChecklistTask(undefined);
      refresh();
    },
  });
  if (isLoading) return <ActivityIndicator />;
  const activeDraft = checklistTask
    ? (checklistDrafts[checklistTask] ?? "")
    : "";
  const visibleTasks = tasks
    .filter((task) => statusFilter === "All" || task.status === statusFilter)
    .sort((left, right) => {
      if (left.status === "Completed" && right.status !== "Completed") return 1;
      if (right.status === "Completed" && left.status !== "Completed") return -1;
      if (!left.dueAt) return 1;
      if (!right.dueAt) return -1;
      return new Date(left.dueAt).getTime() - new Date(right.dueAt).getTime();
    });
  const renderTask = (task: TaskItem) => {
    const completed = task.status === "Completed";
    const member = members.find((x) => x.userId === task.assignedUserId);
    return (
      <View
        key={task.id}
        style={[
          styles.card,
          styles.taskListCard,
          width >= 900 && styles.taskListCardWide,
          completed && styles.completedCard,
        ]}
      >
        <View style={styles.taskHeader}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={`Completar tarea ${task.title}`}
            accessibilityState={{ checked: completed }}
            style={[styles.checkButton, completed && styles.checkButtonDone]}
            onPress={() =>
              updateTask.mutate({
                taskId: task.id,
                status: completed ? "Pending" : "Completed",
              })
            }
          >
            <Text style={styles.checkText}>{completed ? "✓" : ""}</Text>
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text
              style={[styles.cardTitle, completed && styles.completedText]}
            >
              {task.title}
            </Text>
            <Text style={styles.taskListMeta}>
              {member?.name ?? "Sin asignar"} ·{" "}
              {task.dueAt
                ? new Date(task.dueAt).toLocaleDateString("es-ES")
                : "Sin fecha"}{" "}
              · {priorityLabels[task.priority] ?? task.priority}
            </Text>
          </View>
        </View>
        {(task.checklist?.length ?? 0) > 0 && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${expandedTask === task.id ? "Ocultar" : "Mostrar"} pasos de ${task.title}`} style={styles.taskChecklistSummary} onPress={() => setExpandedTask((current) => current === task.id ? undefined : task.id)}>
            <Text style={styles.taskChecklistSummaryText}>{task.checklist?.filter((item) => item.isCompleted).length ?? 0} de {task.checklist?.length ?? 0} pasos completados</Text>
            <Text style={styles.taskChecklistSummaryAction}>{expandedTask === task.id ? "Ocultar" : "Ver pasos"}</Text>
          </Pressable>
        )}
        {expandedTask === task.id && [...(task.checklist ?? [])]
          .sort((a, b) => a.position - b.position)
          .map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="checkbox"
              accessibilityLabel={item.title}
              accessibilityState={{ checked: item.isCompleted }}
              style={styles.checklistRow}
              onPress={() =>
                toggleItem.mutate({
                  taskId: task.id,
                  itemId: item.id,
                  isCompleted: !item.isCompleted,
                })
              }
            >
              <View
                style={[
                  styles.smallCheck,
                  item.isCompleted && styles.smallCheckDone,
                ]}
              >
                <Text style={styles.smallCheckText}>
                  {item.isCompleted ? "✓" : ""}
                </Text>
              </View>
              <Text
                style={[
                  styles.checklistText,
                  item.isCompleted && styles.completedText,
                ]}
              >
                {item.title}
              </Text>
            </Pressable>
          ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Añadir paso a ${task.title}`}
          style={styles.addStepButton}
          onPress={() => setChecklistTask(task.id)}
        >
          <Text style={styles.addStepButtonText}>＋ Añadir paso</Text>
        </Pressable>
        <View style={styles.statusRow}>
          {(["Pending", "InProgress", "Postponed"] as const).map((status) => (
            <Pressable
              key={status}
              accessibilityRole="radio"
              accessibilityLabel={`Mover a ${statusLabels[status]}`}
              accessibilityState={{ selected: task.status === status }}
              style={[
                styles.statusChip,
                task.status === status && styles.statusChipActive,
              ]}
              onPress={() => updateTask.mutate({ taskId: task.id, status })}
            >
              <Text style={styles.statusText}>{statusLabels[status]}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  };
  return (
    <>
      <ScrollView contentContainerStyle={styles.taskOverview}>
        <View style={styles.taskOverviewHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.taskOverviewTitle}>Tareas del hogar</Text>
            <Text style={styles.taskOverviewSubtitle}>Consulta lo importante, completa tareas y cambia su estado sin mover tarjetas entre columnas.</Text>
          </View>
          <View style={styles.taskOverviewProgress}>
            <Text style={styles.taskOverviewProgressValue}>{tasks.filter((task) => task.status !== "Completed").length}</Text>
            <Text style={styles.taskOverviewProgressLabel}>pendientes</Text>
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.taskFilterRow} accessibilityRole="tablist">
          {(["All", "Pending", "InProgress", "Postponed", "Completed"] as const).map((status) => {
            const label = status === "All" ? "Todas" : statusLabels[status];
            const count = status === "All" ? tasks.length : tasks.filter((task) => task.status === status).length;
            return <Pressable key={status} accessibilityRole="tab" accessibilityState={{ selected: statusFilter === status }} style={[styles.taskFilterChip, statusFilter === status && styles.taskFilterChipActive]} onPress={() => setStatusFilter(status)}><Text style={[styles.taskFilterText, statusFilter === status && styles.taskFilterTextActive]}>{label}</Text><Text style={[styles.taskFilterCount, statusFilter === status && styles.taskFilterCountActive]}>{count}</Text></Pressable>;
          })}
        </ScrollView>
        {visibleTasks.length ? <View style={styles.taskSimpleList}>{visibleTasks.map(renderTask)}</View> : <View style={styles.taskEmptyState}><Text style={styles.emptyTitle}>No hay tareas aquí</Text><Text style={styles.subtitle}>Cambia el filtro o crea una tarea nueva.</Text></View>}
      </ScrollView>
      <Modal
        visible={!!checklistTask}
        transparent
        animationType="fade"
        onRequestClose={() => setChecklistTask(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Añadir paso</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar modal"
                style={styles.closeButton}
                onPress={() => setChecklistTask(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.fieldLabel}>Descripción del paso</Text>
            <QuickChoices
              label="Pasos usados en otras tareas"
              options={tasks.filter((task) => task.id !== checklistTask).flatMap((task) => (task.checklist ?? []).map((item) => item.title))}
              onChoose={(value) => checklistTask && setChecklistDrafts((current) => ({ ...current, [checklistTask]: value }))}
            />
            <TextInput
              style={styles.input}
              placeholder="Ej. Limpiar el lavabo"
              value={activeDraft}
              onChangeText={(value) =>
                checklistTask &&
                setChecklistDrafts((current) => ({
                  ...current,
                  [checklistTask]: value,
                }))
              }
            />
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => setChecklistTask(undefined)}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.button,
                  (!activeDraft.trim() || addItem.isPending) &&
                    styles.disabledButton,
                ]}
                disabled={!activeDraft.trim() || addItem.isPending}
                onPress={() =>
                  checklistTask &&
                  addItem.mutate({ taskId: checklistTask, title: activeDraft })
                }
              >
                <Text style={styles.buttonText}>Añadir</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}
const statusLabels: Record<string, string> = {
  Pending: "Pendiente",
  InProgress: "En proceso",
  Completed: "Completada",
  Postponed: "Aplazada",
};
const taskBoardTemplates = [
  {
    key: "daily",
    label: "Rutina diaria",
    description: "Hábitos básicos para mantener el día organizado.",
    cardCount: 5,
  },
  {
    key: "weekly",
    label: "Rutina semanal",
    description: "Planificación, compra y mantenimiento de cada semana.",
    cardCount: 5,
  },
  {
    key: "cleaning",
    label: "Limpieza",
    description: "Tarjetas por zonas con pasos básicos de limpieza.",
    cardCount: 5,
  },
  {
    key: "project",
    label: "Proyecto del hogar",
    description: "Una estructura sencilla para organizar mejoras en casa.",
    cardCount: 5,
  },
];
const priorityLabels: Record<string, string> = {
  Low: "Baja",
  Normal: "Normal",
  High: "Alta",
  Urgent: "Urgente",
};

type ProductItem = {
  id: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  minimumQuantity: number;
  location?: string;
  barcode?: string;
};
function BarcodeScannerModal({
  visible,
  products,
  homeId,
  onClose,
}: {
  visible: boolean;
  products: ProductItem[];
  homeId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const [locked, setLocked] = useState(false);
  const [code, setCode] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [found, setFound] = useState<ProductItem>();
  const [missing, setMissing] = useState(false);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("unidad");
  const [quantity, setQuantity] = useState("1");
  const [minimum, setMinimum] = useState("1");
  const [location, setLocation] = useState("");
  const [category, setCategory] = useState<string>(productCategories[0]);
  const [linkProductId, setLinkProductId] = useState<string>();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["products", homeId] });
    qc.invalidateQueries({ queryKey: ["alerts", homeId] });
  };
  const reset = () => {
    setLocked(false);
    setCode("");
    setManualCode("");
    setFound(undefined);
    setMissing(false);
    setName("");
    setUnit("unidad");
    setQuantity("1");
    setMinimum("1");
    setLocation("");
    setCategory(productCategories[0]);
    setLinkProductId(undefined);
  };
  const close = () => {
    reset();
    onClose();
  };
  const lookup = async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    setLocked(true);
    setCode(value);
    setMissing(false);
    setFound(undefined);
    try {
      setFound(
        await request(
          `/api/homes/${homeId}/products/by-barcode/${encodeURIComponent(value)}`,
        ),
      );
    } catch (error) {
      if (messageFrom(error).includes("404")) setMissing(true);
      else {
        Alert.alert("No se pudo consultar el código", messageFrom(error));
        setLocked(false);
      }
    }
  };
  const scan = (result: BarcodeScanningResult) => {
    if (!locked) lookup(result.data);
  };
  const create = useMutation({
    mutationFn: () =>
      request(`/api/homes/${homeId}/products`, {
        method: "POST",
        body: JSON.stringify({
          name,
          quantity: inventoryNumber(quantity),
          unit,
          minimumQuantity: inventoryNumber(minimum),
          location: location.trim() || null,
          barcode: code,
          category,
        }),
      }),
    onSuccess: (product: ProductItem) => {
      setFound(product);
      setMissing(false);
      refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudo crear el producto", error.message),
  });
  const link = useMutation({
    mutationFn: () =>
      request(`/api/homes/${homeId}/products/${linkProductId}/barcode`, {
        method: "PUT",
        body: JSON.stringify({ barcode: code }),
      }),
    onSuccess: (product: ProductItem) => {
      setFound(product);
      setMissing(false);
      refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudo vincular el código", error.message),
  });
  const increment = useMutation({
    mutationFn: () =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/products/${found!.id}/movements`,
        {
          method: "POST",
          body: JSON.stringify({
            quantityDelta: 1,
            reason: "BarcodeScan",
            idempotencyKey: `scan-${Date.now()}-${Math.random()}`,
          }),
        },
      ),
    onSuccess: () => {
      refresh();
      close();
    },
    onError: (error) =>
      Alert.alert("No se pudo actualizar el stock", error.message),
  });
  const canCreate =
    name.trim() && unit.trim() && Number.isFinite(inventoryNumber(quantity)) && Number.isFinite(inventoryNumber(minimum));
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.scannerPage}>
        <View style={styles.secondaryHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Volver al inventario"
            style={styles.backButton}
            onPress={close}
          >
            <Text style={styles.backButtonText}>← Volver</Text>
          </Pressable>
          <View>
            <Text style={styles.eyebrow}>INVENTARIO</Text>
            <Text style={styles.modalTitle}>Escanear producto</Text>
          </View>
        </View>
        {!code ? (
          <>
            <View style={styles.manualBarcode}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Código manual"
                value={manualCode}
                onChangeText={setManualCode}
                autoCapitalize="none"
              />
              <Pressable
                style={styles.smallPrimaryButton}
                onPress={() => lookup(manualCode)}
              >
                <Text style={styles.smallPrimaryText}>Buscar</Text>
              </Pressable>
            </View>
            {!permission ? (
              <ActivityIndicator />
            ) : !permission.granted ? (
              <View style={styles.empty}>
                <Text style={styles.cardTitle}>Permiso de cámara</Text>
                <Text style={styles.muted}>
                  Necesitamos la cámara para leer el código del producto.
                </Text>
                <Pressable style={styles.button} onPress={requestPermission}>
                  <Text style={styles.buttonText}>Permitir cámara</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.cameraFrame}>
                <CameraView
                  style={styles.camera}
                  facing="back"
                  barcodeScannerSettings={{
                    barcodeTypes: [
                      "ean13",
                      "ean8",
                      "upc_a",
                      "upc_e",
                      "code128",
                      "code39",
                      "code93",
                      "itf14",
                      "codabar",
                      "datamatrix",
                    ],
                  }}
                  onBarcodeScanned={locked ? undefined : scan}
                />
                <View style={styles.scanGuide} />
                <Text style={styles.cameraHelp}>
                  Coloca el código dentro del recuadro
                </Text>
              </View>
            )}
          </>
        ) : found ? (
          <View style={styles.scanResult}>
            <Text style={styles.eyebrow}>PRODUCTO ENCONTRADO</Text>
            <Text style={styles.brand}>{found.name}</Text>
            <Text style={styles.muted}>
              {found.quantity} {found.unit} ·{" "}
              {found.location ?? "Sin ubicación"}
            </Text>
            <Text style={styles.barcodeText}>{code}</Text>
            <Pressable
              style={styles.button}
              disabled={increment.isPending}
              onPress={() => increment.mutate()}
            >
              <Text style={styles.buttonText}>Añadir 1 al inventario</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={reset}>
              <Text style={styles.secondaryButtonText}>Escanear otro</Text>
            </Pressable>
          </View>
        ) : missing ? (
          <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 30 }}>
            <Text style={styles.eyebrow}>CÓDIGO NO REGISTRADO</Text>
            <Text style={styles.barcodeText}>{code}</Text>
            <Text style={styles.sectionTitle}>Crear producto</Text>
            <TextInput
              style={styles.input}
              placeholder="Nombre"
              value={name}
              onChangeText={setName}
            />
            <View style={styles.manualBarcode}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Cantidad"
                keyboardType="decimal-pad"
                value={quantity}
                onChangeText={setQuantity}
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Unidad"
                value={unit}
                onChangeText={setUnit}
              />
            </View>
            <TextInput
              style={styles.input}
              placeholder="Stock mínimo"
              keyboardType="decimal-pad"
              value={minimum}
              onChangeText={setMinimum}
            />
            <TextInput
              style={styles.input}
              placeholder="Ubicación"
              value={location}
              onChangeText={setLocation}
            />
            <Text style={styles.fieldLabel}>Categoría</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.inventoryCategoryChips}>
              {productCategories.map((item) => <Pressable key={item} style={[styles.inventoryCategoryChip, category === item && styles.inventoryCategoryChipActive]} onPress={() => setCategory(item)}><Text style={[styles.inventoryCategoryChipText, category === item && styles.inventoryCategoryChipTextActive]}>{item}</Text></Pressable>)}
            </ScrollView>
            <Pressable
              style={[
                styles.button,
                (!canCreate || create.isPending) && styles.disabledButton,
              ]}
              disabled={!canCreate || create.isPending}
              onPress={() => create.mutate()}
            >
              <Text style={styles.buttonText}>Crear con este código</Text>
            </Pressable>
            <Text style={styles.sectionTitle}>
              O vincularlo a uno existente
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {products
                .filter((product) => !product.barcode)
                .map((product) => (
                  <Pressable
                    key={product.id}
                    style={[
                      styles.memberChip,
                      linkProductId === product.id && styles.memberChipActive,
                    ]}
                    onPress={() => setLinkProductId(product.id)}
                  >
                    <Text>{product.name}</Text>
                  </Pressable>
                ))}
            </ScrollView>
            <Pressable
              style={[
                styles.secondaryButton,
                (!linkProductId || link.isPending) && styles.disabledButton,
              ]}
              disabled={!linkProductId || link.isPending}
              onPress={() => link.mutate()}
            >
              <Text style={styles.secondaryButtonText}>
                Vincular producto seleccionado
              </Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={reset}>
              <Text style={styles.secondaryButtonText}>Escanear otro</Text>
            </Pressable>
          </ScrollView>
        ) : (
          <ActivityIndicator />
        )}
      </SafeAreaView>
    </Modal>
  );
}
const inventoryNumber = (value: string) => {
  const clean = value.trim().replace(",", ".");
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(clean) ? Number(clean) : NaN;
};
type StockBatch = { id: string; quantity: number; expiresOn: string; lotCode?: string; location?: string };
const initialProductDetails = { quantity: "0", unit: "unidad", minimum: "0", location: "" };

function InventoryBoard({
  products,
  homeId,
  isLoading,
  loadFailed,
  onReload,
  onOpenList,
}: {
  products: ProductItem[];
  homeId: string;
  isLoading: boolean;
  loadFailed: boolean;
  onReload: () => void;
  onOpenList: (id: string) => void;
}) {
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const [categoryProduct, setCategoryProduct] = useState<ProductItem>();
  const [categoryDraft, setCategoryDraft] = useState("Otros");
  const [detailName, setDetailName] = useState("");
  const [detailLocation, setDetailLocation] = useState("");
  const [detailMinimum, setDetailMinimum] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [onlyLow, setOnlyLow] = useState(false);
  const [notice, setNotice] = useState<string | { text: string; listId: string; listName: string }>("");
  const [runOut, setRunOut] = useState<{ product: ProductItem; key: string }>();
  const [productActions, setProductActions] = useState<string>();
  const [restock, setRestock] = useState<{ key: string; rows: DraftProduct[] }>();
  const replenish = useMutation({
    mutationFn: ({ name, rows, key }: { name: string; rows: DraftRows; key: string }) =>
      saveShoppingBatch(homeId, name, rows, key),
    onSuccess: async (created) => {
      await qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      setRestock(undefined);
      onOpenList(created.id);
    },
  });
  const [adjustment, setAdjustment] = useState<{ product: ProductItem; direction: 1 | -1; key: string }>();
  const [adjustQuantity, setAdjustQuantity] = useState("1");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [batchProduct, setBatchProduct] = useState<ProductItem>();
  const [batchQuantity, setBatchQuantity] = useState("1");
  const [expiresOn, setExpiresOn] = useState("");
  const [lotCode, setLotCode] = useState("");
  const [batchLocation, setBatchLocation] = useState("");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["products", homeId] });
    qc.invalidateQueries({ queryKey: ["alerts", homeId] });
    qc.invalidateQueries({ queryKey: ["inventory-batches", homeId] });
  };
  const productId = adjustment?.product.id;
  const batchList = useQuery<StockBatch[]>({
    queryKey: ["inventory-batches", homeId, productId],
    queryFn: () => request(`/api/homes/${homeId}/products/${productId}/batches`),
    enabled: adjustment?.direction === -1,
  });
  const selectedBatch = batchList.data?.find((batch) => batch.id === selectedBatchId);
  const totalStock = products.find((product) => product.id === productId)?.quantity ?? 0;
  const available = selectedBatch ? Math.min(selectedBatch.quantity, totalStock) : totalStock;
  const adjustmentAmount = inventoryNumber(adjustQuantity);
  const canAdjust = Number.isFinite(adjustmentAmount) && adjustmentAmount > 0 &&
    (adjustment?.direction === 1 || ((!selectedBatchId || !!selectedBatch) &&
      available > 0 && adjustmentAmount <= available + Number.EPSILON * Math.max(1, totalStock)));
  const movement = useMutation({
    mutationFn: ({ product, direction, key, amount, batchId }: NonNullable<typeof adjustment> & { amount: number; batchId?: string }) => {
      const base = `/api/homes/${homeId}/products/${product.id}`;
      return queueableRequest(homeId, batchId ? `${base}/batches/${batchId}/consume` : `${base}/movements`, {
        method: "POST",
        body: JSON.stringify(batchId
          ? { quantity: amount, idempotencyKey: key }
          : { quantityDelta: direction * amount, reason: "ManualAdjustment", idempotencyKey: key, useBatches: direction === -1 }),
      });
    },
    onSuccess: (result) => {
      setAdjustment(undefined);
      setNotice(result?.queued ? "El ajuste se enviará al recuperar la conexión." : "Stock actualizado.");
      refresh();
    },
  });
  const openAdjustment = (product: ProductItem, direction: 1 | -1) => {
    movement.reset();
    setSelectedBatchId("");
    setAdjustQuantity(direction === -1 && product.quantity < 1 ? String(product.quantity) : "1");
    setAdjustment({ product, direction, key: newOperationKey("stock") });
  };
  const saveCategory = useMutation({
    mutationFn: (id: string) =>
      request(`/api/homes/${homeId}/products/${id}`, {
        method: "PUT",
        body: JSON.stringify({ category: categoryDraft, name: detailName.trim(), location: detailLocation.trim() || null, minimumQuantity: inventoryNumber(detailMinimum) }),
      }),
    onSuccess: () => { setCategoryProduct(undefined); refresh(); },
  });
  const removeProduct = useMutation({
    mutationFn: (id: string) => request(`/api/homes/${homeId}/products/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => {
      qc.setQueryData<ProductItem[]>(["products", homeId], (current) => current?.filter((product) => product.id !== id));
      setNotice("Producto borrado del inventario.");
      void qc.invalidateQueries({ queryKey: ["recipes", homeId] });
      void qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      refresh();
    },
  });
  const confirmRemove = (product: ProductItem) => confirmDestructiveAction(
    "Borrar producto del inventario",
    `Se borrará «${product.name}» con su stock y sus lotes. Se conservarán las recetas y las compras.`,
    "Borrar producto",
    () => {
      setNotice("");
      removeProduct.mutate(product.id);
    },
  );
  const createBatch = useMutation({
    mutationFn: () =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/products/${batchProduct!.id}/batches`,
        {
          method: "POST",
          body: JSON.stringify({
            quantity: inventoryNumber(batchQuantity),
            expiresOn,
            lotCode: lotCode.trim() || null,
            location: batchLocation.trim() || null,
            idempotencyKey: `batch-${Date.now()}-${Math.random()}`,
          }),
        },
      ),
    onSuccess: () => {
      setBatchProduct(undefined);
      setBatchQuantity("1");
      setLotCode("");
      setBatchLocation("");
      refresh();
    },
  });
  if (isLoading) return <ActivityIndicator />;
  if (loadFailed) return <PanelError message="No se pudo cargar el inventario." onRetry={onReload} />;
  const validBatch =
    !!batchProduct &&
    Number.isFinite(inventoryNumber(batchQuantity)) && inventoryNumber(batchQuantity) > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(expiresOn) && toDateKey(new Date(`${expiresOn}T12:00:00`)) === expiresOn;
  const normalizeSearch = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-ES");
  const searchText = normalizeSearch(search.trim());
  const visibleProducts = products.filter((p) => (!onlyLow || p.quantity <= p.minimumQuantity) &&
    [p.name, p.location, p.barcode].some((value) => normalizeSearch(value ?? "").includes(searchText)));
  const groupedProducts = productCategories
    .map((category) => ({
      category,
      products: visibleProducts.filter((product) => (productCategories.find((value) => value === product.category) ?? "Otros") === category),
    }))
    .filter((group) => group.products.length && (!categoryFilter || group.category === categoryFilter));
  const lowStockCount = products.filter(
    (product) => product.quantity <= product.minimumQuantity,
  ).length;
  const openRestock = (items: ProductItem[]) => {
    replenish.reset();
    setRestock({
      key: newOperationKey("restock"),
      rows: items.map((item) => ({
        ...item,
        quantity: item.minimumQuantity > item.quantity
          ? Number((item.minimumQuantity - item.quantity).toPrecision(12))
          : 1,
      })),
    });
  };
  const quickStock = (product: ProductItem, direction: 1 | -1) => {
    setNotice("");
    movement.mutate({ product, direction, key: newOperationKey("stock"), amount: 1 });
  };
  const wideCards = width >= 760;
  return (
    <>
      {removeProduct.error && <PanelError message={`No se pudo borrar el producto. ${messageFrom(removeProduct.error)}`} />}
      {movement.error && !adjustment && <PanelError message={messageFrom(movement.error)} />}
      {!!notice && <Text accessibilityLiveRegion="polite" style={styles.panelMeta}>{typeof notice === "string" ? notice : notice.text}</Text>}
      {typeof notice !== "string" && <AccessibleButton label={`Abrir ${notice.listName}`} style={styles.secondaryButton}
        textStyle={styles.secondaryButtonText} onPress={() => onOpenList(notice.listId)} />}
      {products.length ? (
        <ScrollView contentContainerStyle={styles.inventoryContent}>
          <View style={styles.inventoryOverview}>
            <View style={{ flex: 1 }}><Text style={styles.eyebrow}>INVENTARIO DEL HOGAR</Text><Text style={styles.inventoryOverviewTitle}>{products.length} productos organizados</Text><Text style={styles.inventoryOverviewText}>{lowStockCount ? `${lowStockCount} necesitan reposición` : "Todo tiene suficiente stock"}</Text></View>
            <AccessibleButton label="Escanear" style={styles.scanButton} textStyle={styles.scanButtonText} onPress={() => setScannerOpen(true)} />
          </View>
          {!!lowStockCount && (
            <AccessibleButton label={`Preparar reposición (${lowStockCount})`} style={styles.secondaryButton} textStyle={styles.secondaryButtonText}
              onPress={() => openRestock(products.filter((product) => product.quantity <= product.minimumQuantity))} />
          )}
          <View style={styles.panelToolbar}>
            <TextInput accessibilityLabel="Buscar en el inventario" placeholder="Buscar por producto, ubicación o código" style={styles.input} value={search} onChangeText={setSearch} />
            <View style={styles.inventoryCategoryOptions}>
              {["", ...productCategories].map((category) => (
                <Pressable key={category} accessibilityRole="button" accessibilityState={{ selected: categoryFilter === category }}
                  style={[styles.inventoryCategoryChip, categoryFilter === category && styles.inventoryCategoryChipActive]} onPress={() => setCategoryFilter(category)}>
                  <Text style={styles.inventoryCategoryChipText}>{category || "Todas"}</Text>
                </Pressable>
              ))}
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: onlyLow }}
                style={[styles.inventoryCategoryChip, onlyLow && styles.inventoryCategoryChipActive]} onPress={() => setOnlyLow((value) => !value)}>
                <Text style={styles.inventoryCategoryChipText}>Solo stock bajo</Text>
              </Pressable>
            </View>
          </View>
          {groupedProducts.length === 0 && <Text style={styles.panelMeta}>No hay productos con esos filtros.</Text>}
          {groupedProducts.map((group) => <View key={group.category} style={styles.inventorySection}>
            <View style={styles.inventorySectionHeader}><Text style={styles.inventorySectionTitle}>{group.category}</Text><Text style={styles.inventorySectionCount}>{group.products.length}</Text></View>
            <View style={styles.inventoryGrid}>
          {group.products.map((product) => {
            const low = product.quantity <= product.minimumQuantity;
            return (
              <View key={product.id} style={[styles.inventoryCard, wideCards && styles.inventoryCardWide]}>
                <View style={styles.inventoryHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{product.name}</Text>
                    <Text style={styles.panelMeta}>
                      {product.location ?? "Sin ubicación"}
                      {product.quantity === 0 ? " · Agotado" : low ? " · Stock bajo" : ""}
                      {product.barcode ? ` · ${product.barcode}` : ""}
                    </Text>
                  </View>
                  <View
                    style={[styles.stockBadge, low && styles.lowStockBadge]}
                  >
                    <Text style={styles.stockNumber}>{product.quantity}</Text>
                    <Text style={styles.stockUnit}>{product.unit}</Text>
                  </View>
                </View>
                <View style={styles.stockActions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Retirar una unidad de ${product.name}`}
                    style={styles.stockAction} disabled={product.quantity < 1 || movement.isPending}
                    onPress={() => quickStock(product, -1)}><Text style={styles.stockActionText}>−1</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Añadir una unidad a ${product.name}`}
                    style={styles.stockAction} disabled={movement.isPending}
                    onPress={() => quickStock(product, 1)}><Text style={styles.stockActionText}>+1</Text></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Se acabó ${product.name}`}
                    style={[styles.stockAction, styles.stockRunOutAction]} disabled={movement.isPending}
                    onPress={() => { setNotice(""); setRunOut({ product, key: newOperationKey("run-out") }); }}>
                    <Text style={styles.stockActionText}>Se acabó</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Opciones de ${product.name}`}
                    aria-expanded={productActions === product.id} style={styles.stockAction}
                    onPress={() => setProductActions(productActions === product.id ? undefined : product.id)}>
                    <Text style={styles.stockActionText}>Más</Text>
                  </Pressable>
                </View>
                {productActions === product.id && <>
                <View style={styles.stockActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Retirar stock de ${product.name}`}
                    accessibilityState={{ disabled: product.quantity <= 0 }}
                    disabled={product.quantity <= 0}
                    style={[styles.stockAction, product.quantity <= 0 && styles.disabledButton]}
                    onPress={() => openAdjustment(product, -1)}
                  >
                    <Text style={styles.stockActionText}>− Retirar</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Añadir stock a ${product.name}`}
                    style={styles.stockAction}
                    onPress={() => openAdjustment(product, 1)}
                  >
                    <Text style={styles.stockActionText}>＋ Añadir</Text>
                  </Pressable>
                </View>
                <AccessibleButton label={`Poner ${product.name} en compras`} style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText} onPress={() => openRestock([product])} />
                <AccessibleButton
                  label="Editar producto"
                  style={styles.recipeShoppingButton}
                  textStyle={styles.recipeShoppingButtonText}
                  onPress={() => {
                    saveCategory.reset();
                    setCategoryProduct(product);
                    setCategoryDraft(product.category || "Otros");
                    setDetailName(product.name);
                    setDetailLocation(product.location ?? "");
                    setDetailMinimum(String(product.minimumQuantity));
                  }}
                />
                <Pressable
                  style={styles.batchButton}
                  onPress={() => {
                    createBatch.reset();
                    setBatchQuantity("1");
                    setLotCode("");
                    setBatchProduct(product);
                    setBatchLocation(product.location ?? "");
                    setExpiresOn(
                      toDateKey(new Date(Date.now() + 7 * 86400000)),
                    );
                  }}
                >
                  <Text style={styles.batchButtonText}>
                    ＋ Lote con caducidad
                  </Text>
                </Pressable>
                <AccessibleButton
                  label={`Borrar ${product.name}`}
                  style={[styles.expiryAction, styles.inventoryDeleteAction]}
                  textStyle={styles.expiryActionText}
                  busy={removeProduct.isPending && removeProduct.variables === product.id}
                  disabled={removeProduct.isPending}
                  onPress={() => confirmRemove(product)}
                >
                  <Text style={styles.expiryActionText}>Borrar producto</Text>
                </AccessibleButton>
                </>}
              </View>
            );
          })}
            </View>
          </View>)}
        </ScrollView>
      ) : (
        <View style={styles.empty}>
          <Text style={styles.cardTitle}>Inventario vacío</Text>
          <Text style={styles.muted}>
            Escanea un producto o añádelo desde el botón superior.
          </Text>
          <Pressable style={styles.scanButton} onPress={() => setScannerOpen(true)}><Text style={styles.scanButtonText}>▣ Escanear código de barras</Text></Pressable>
        </View>
      )}
      <BarcodeScannerModal
        visible={scannerOpen}
        products={products}
        homeId={homeId}
        onClose={() => setScannerOpen(false)}
      />
      {runOut && <RunOutDialog key={runOut.key}
        homeId={homeId} productId={runOut.product.id} productName={runOut.product.name}
        load={() => request(`/api/homes/${homeId}/products/${runOut.product.id}/run-out-preview`)}
        confirm={(input) => request(`/api/homes/${homeId}/products/${runOut.product.id}/run-out`, {
          method: "POST", body: JSON.stringify({ ...input, idempotencyKey: runOut.key }),
        })}
        onDone={(result) => {
          setRunOut(undefined);
          refresh();
          void qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
          void qc.invalidateQueries({ queryKey: ["recipe-suggestions", homeId] });
          if (!result.pending) {
            setNotice("El producto ya se había marcado como agotado.");
            return;
          }
          const { listId, listName, isPurchased } = result.pending;
          const text = result.added ? `Agotado. Añadido a «${listName}».`
            : `Agotado. Ya estaba ${isPurchased ? "por recibir" : "por comprar"} en «${listName}».`;
          setNotice({ text, listId, listName });
        }}
        onClose={() => setRunOut(undefined)} />}
      {restock && (
        <ShoppingDraft key={restock.key} name={restock.rows.length === 1 ? `Reponer ${restock.rows[0].name.slice(0, 111)}` : "Reposición del hogar"}
          rows={restock.rows} busy={replenish.isPending}
          error={replenish.error ? messageFrom(replenish.error) : undefined}
          onClose={() => setRestock(undefined)}
          onSave={(name, rows) => replenish.mutate({ name, rows, key: restock.key })}
        />
      )}
      <Modal visible={!!adjustment} transparent animationType="fade" onRequestClose={() => setAdjustment(undefined)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{adjustment?.direction === -1 ? "Retirar stock" : "Añadir stock"}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Cerrar ajuste" style={styles.closeButton} onPress={() => setAdjustment(undefined)}>
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.panelEditor}>
              <Text style={styles.cardTitle}>{adjustment?.product.name}</Text>
              {adjustment?.direction === -1 && (
                  <>
                    {batchList.isLoading && <Text style={styles.panelMeta}>Cargando lotes para elegir uno en concreto…</Text>}
                    {batchList.isError && <Text style={styles.panelMeta}>Puedes retirar stock en modo automático aunque no se pueda cargar el listado de lotes.</Text>}
                    {!!batchList.data?.length && <View style={styles.inventoryCategoryOptions}>
                      {[["", "Automático"], ...batchList.data.map((batch) =>
                        [batch.id, `${batch.lotCode || "Lote"} · ${readableDate(batch.expiresOn)} · ${batch.quantity} ${adjustment.product.unit}`]
                      )].map(([id, label]) => (
                        <Pressable key={id} accessibilityRole="radio" accessibilityState={{ selected: selectedBatchId === id }}
                          style={[styles.inventoryCategoryChip, selectedBatchId === id && styles.inventoryCategoryChipActive]} onPress={() => setSelectedBatchId(id)}>
                          <Text style={styles.inventoryCategoryChipText}>{label}</Text>
                        </Pressable>
                      ))}
                    </View>}
                    {!selectedBatchId && !!batchList.data?.length &&
                      <Text style={styles.panelMeta}>Se usa primero el stock sin lote. Si falta, se descuenta de los lotes que caducan antes.</Text>}
                    <Text style={styles.panelMeta}>Disponible para retirar: {available.toLocaleString("es-ES", { maximumFractionDigits: 12 })} {adjustment.product.unit}</Text>
                  </>
              )}
              <Text style={styles.fieldLabel}>Cantidad ({adjustment?.product.unit})</Text>
              <QuickChoices label="Elegir cantidad" options={["1", "2", "3", "5", "10"].filter((amount) =>
                adjustment?.direction !== -1 || Number(amount) <= available,
              )} onChoose={setAdjustQuantity} />
              <TextInput accessibilityLabel="Cantidad del ajuste" style={styles.input} keyboardType="decimal-pad" value={adjustQuantity} onChangeText={setAdjustQuantity} />
              {movement.error && <PanelError message={messageFrom(movement.error)} />}
            </ScrollView>
            <AccessibleButton label="Guardar ajuste" style={styles.button} textStyle={styles.buttonText} disabled={!canAdjust}
              busy={movement.isPending} onPress={() => adjustment && movement.mutate({ ...adjustment, amount: adjustmentAmount, batchId: selectedBatch?.id })} />
          </View>
        </View>
      </Modal>
      <Modal visible={!!categoryProduct} transparent animationType="fade" onRequestClose={() => setCategoryProduct(undefined)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <Text style={styles.modalTitle}>Editar producto</Text>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.panelEditor}>
            <Text style={styles.fieldLabel}>Nombre</Text>
            <TextInput accessibilityLabel="Nombre del producto" style={styles.input} maxLength={120} value={detailName} onChangeText={setDetailName} />
            <Text style={styles.fieldLabel}>Ubicación</Text>
            <TextInput accessibilityLabel="Ubicación del producto" style={styles.input} maxLength={120} value={detailLocation} onChangeText={setDetailLocation} />
            <Text style={styles.fieldLabel}>Stock mínimo ({categoryProduct?.unit})</Text>
            <TextInput accessibilityLabel="Stock mínimo" style={styles.input} keyboardType="decimal-pad" value={detailMinimum} onChangeText={setDetailMinimum} />
            <Text style={styles.fieldLabel}>Categoría</Text>
            <View style={styles.inventoryCategoryOptions}>
              {productCategories.map((item) => (
                <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: categoryDraft === item }}
                  style={[styles.inventoryCategoryChip, categoryDraft === item && styles.inventoryCategoryChipActive]}
                  onPress={() => setCategoryDraft(item)}>
                  <Text style={styles.inventoryCategoryChipText}>{item}</Text>
                </Pressable>
              ))}
            </View>
            {saveCategory.error && <Text accessibilityRole="alert">{messageFrom(saveCategory.error)}</Text>}
            </ScrollView>
            <View style={styles.modalActions}>
              <AccessibleButton label="Cancelar" style={styles.secondaryButton} textStyle={styles.secondaryButtonText}
                onPress={() => setCategoryProduct(undefined)} />
              <AccessibleButton label="Guardar producto" style={styles.button} textStyle={styles.buttonText}
                disabled={!detailName.trim() || !Number.isFinite(inventoryNumber(detailMinimum))}
                busy={saveCategory.isPending} onPress={() => categoryProduct && saveCategory.mutate(categoryProduct.id)} />
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!batchProduct}
        transparent
        animationType="fade"
        onRequestClose={() => setBatchProduct(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.eyebrow}>ENTRADA DE INVENTARIO</Text>
                <Text style={styles.modalTitle}>{batchProduct?.name}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar modal"
                style={styles.closeButton}
                onPress={() => setBatchProduct(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.panelEditor} keyboardShouldPersistTaps="handled">
            <Text style={styles.fieldLabel}>
              Cantidad ({batchProduct?.unit})
            </Text>
            <QuickChoices label="Elegir cantidad del lote" options={["1", "2", "3", "5", "10"]} onChoose={setBatchQuantity} />
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={batchQuantity}
              onChangeText={setBatchQuantity}
            />
            <Text style={styles.fieldLabel}>Fecha de caducidad</Text>
            <DateChoices onChoose={setExpiresOn} presets={[["Mañana", 1], ["En 3 días", 3], ["En 7 días", 7], ["En 14 días", 14], ["En 30 días", 30]]} />
            <TextInput
              style={styles.input}
              placeholder="AAAA-MM-DD"
              value={expiresOn}
              onChangeText={setExpiresOn}
            />
            <Text style={styles.fieldLabel}>Lote (opcional)</Text>
            <TextInput
              style={styles.input}
              placeholder="Ej. L-2026-04"
              value={lotCode}
              onChangeText={setLotCode}
            />
            <Text style={styles.fieldLabel}>Ubicación (opcional)</Text>
            <QuickChoices label="Elegir ubicación del lote" options={[batchProduct?.location ?? "", ...stockLocations]} onChoose={setBatchLocation} />
            <TextInput
              style={styles.input}
              placeholder="Ej. Despensa"
              value={batchLocation}
              onChangeText={setBatchLocation}
            />
            {createBatch.error && <PanelError message={messageFrom(createBatch.error)} />}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => setBatchProduct(undefined)}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.button,
                  (!validBatch || createBatch.isPending) &&
                    styles.disabledButton,
                ]}
                disabled={!validBatch || createBatch.isPending}
                onPress={() => createBatch.mutate()}
              >
                <Text style={styles.buttonText}>
                  {createBatch.isPending ? "Guardando…" : "Guardar lote"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

function PanelFilters<T extends string>({
  options, value, onChange, label,
}: {
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <View style={styles.panelFilters} accessibilityRole="tablist" accessibilityLabel={label}>
      {options.map(([key, text]) => (
        <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: key === value }}
          style={[styles.panelFilter, key === value && styles.panelFilterActive]} onPress={() => onChange(key)}>
          <Text style={styles.panelFilterText}>{text}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function PanelError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.panelError}>
      <Text accessibilityRole="alert" style={styles.panelErrorText}>{message}</Text>
      {onRetry && <AccessibleButton label="Reintentar" style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={onRetry} />}
    </View>
  );
}

function readableDate(dateKey: string) {
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
}

type LowStockAlert = ProductItem;
type ExpiryAlert = {
  id: string;
  productId: string;
  productName: string;
  unit: string;
  quantity: number;
  expiresOn: string;
  lotCode?: string;
  location?: string;
  daysRemaining: number;
};
type HomeAlerts = {
  generatedFor: string;
  thresholdDays: number;
  lowStock: LowStockAlert[];
  expiring: ExpiryAlert[];
};
function AlertsPanel({
  homeId,
  onClose,
  onInventory,
}: {
  homeId: string;
  onClose: () => void;
  onInventory: () => void;
}) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<"all" | "stock" | "expired" | "upcoming">("all");
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const alerts = useQuery<HomeAlerts>({
    queryKey: ["alerts", homeId, days],
    queryFn: () => request(`/api/homes/${homeId}/alerts?days=${days}`),
  });
  const consume = useMutation({
    mutationFn: (batch: ExpiryAlert) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/products/${batch.productId}/batches/${batch.id}/consume`,
        {
          method: "POST",
          body: JSON.stringify({
            quantity: batch.quantity,
            idempotencyKey: `expiry-${Date.now()}-${Math.random()}`,
          }),
        },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["alerts", homeId] });
      qc.invalidateQueries({ queryKey: ["products", homeId] });
    },
  });
  const exhaust = (batch: ExpiryAlert) =>
    confirmDestructiveAction(
      "Marcar lote agotado",
      `Se retirarán ${batch.quantity} ${batch.unit} de ${batch.productName}.`,
      "Retirar lote",
      () => consume.mutate(batch),
    );
  const stock = [...(alerts.data?.lowStock ?? [])].sort((a, b) => a.quantity - b.quantity);
  const batches = alerts.data?.expiring ?? [];
  const expired = batches.filter((batch) => batch.daysRemaining < 0);
  const upcoming = batches.filter((batch) => batch.daysRemaining >= 0);
  const visibleBatches = filter === "expired" ? expired : filter === "upcoming" ? upcoming : batches;
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.secondaryHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={styles.backButton}
          onPress={onClose}
        >
          <Text style={styles.backButtonText}>← Volver</Text>
        </Pressable>
        <View>
          <Text style={styles.eyebrow}>INVENTARIO</Text>
          <Text style={styles.brand} accessibilityRole="header">Alertas</Text>
        </View>
      </View>
      {alerts.isLoading ? (
        <ActivityIndicator />
      ) : alerts.isError ? (
        <PanelError message="No se pudieron cargar las alertas." onRetry={() => void alerts.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={styles.panelContent}>
          <View style={styles.panelToolbar}>
            <PanelFilters label="Tipo de alerta" value={filter} onChange={setFilter} options={[
              ["all", "Todas"], ["stock", `Stock bajo · ${stock.length}`],
              ["expired", `Caducados · ${expired.length}`], ["upcoming", `Próximos · ${upcoming.length}`],
            ]} />
            {filter !== "stock" && <PanelFilters label="Horizonte de caducidad" value={days} onChange={setDays}
              options={[["7", "7 días"], ["14", "14 días"], ["30", "30 días"]]} />}
          </View>
          {consume.error && <PanelError message={`No se pudo retirar el lote. ${messageFrom(consume.error)}`} />}
          {(filter === "all" || filter === "stock") && <>
          <Text style={styles.sectionTitle}>Stock bajo</Text>
          {stock.length ? (
            stock.map((product) => (
              <View key={product.id} style={styles.card}>
                <View style={styles.inventoryHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{product.name}</Text>
                    <Text style={styles.panelMeta}>
                      Mínimo: {product.minimumQuantity} {product.unit} ·{" "}
                      {product.location ?? "Sin ubicación"}
                    </Text>
                  </View>
                  <View style={[styles.stockBadge, styles.lowStockBadge]}>
                    <Text style={styles.stockNumber}>{product.quantity}</Text>
                    <Text style={styles.stockUnit}>{product.unit}</Text>
                  </View>
                </View>
              </View>
            ))
          ) : (
            <Text style={styles.panelMeta}>No hay productos bajo mínimos.</Text>
          )}
          {stock.length > 0 && <AccessibleButton label="Abrir inventario" style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={onInventory} />}
          </>}
          {filter !== "stock" && <>
          <Text style={styles.sectionTitle}>{filter === "expired" ? "Lotes caducados" : filter === "upcoming" ? "Próximas caducidades" : "Caducidades"}</Text>
          {visibleBatches.length ? (
            visibleBatches.map((batch) => (
              <View key={batch.id} style={styles.card}>
                <View style={styles.inventoryHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{batch.productName}</Text>
                    <Text style={styles.panelMeta}>
                      {readableDate(batch.expiresOn)} ·{" "}
                      {batch.daysRemaining < 0
                        ? `Caducó hace ${Math.abs(batch.daysRemaining)} días`
                        : batch.daysRemaining === 0
                          ? "Caduca hoy"
                          : `${batch.daysRemaining} días`}
                    </Text>
                    <Text style={styles.panelMeta}>
                      {batch.quantity} {batch.unit}
                      {batch.lotCode ? ` · Lote ${batch.lotCode}` : ""}
                      {batch.location ? ` · ${batch.location}` : ""}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Marcar como agotado el lote de ${batch.productName}`}
                    style={styles.expiryAction}
                    disabled={consume.isPending}
                    onPress={() => exhaust(batch)}
                  >
                    <Text style={styles.expiryActionText}>Agotado</Text>
                  </Pressable>
                </View>
              </View>
            ))
          ) : (
            <Text style={styles.panelMeta}>{filter === "expired" ? "No hay lotes caducados." : `No hay lotes que revisar en este periodo de ${days} días.`}</Text>
          )}
          </>}
        </ScrollView>
      )}
    </View>
  );
}

type ReminderItem = {
  id: string;
  targetType: "Task" | "Event";
  targetId: string;
  title: string;
  scheduledAt: string;
  sentAt?: string;
  deliveryAttempts: number;
  lastError?: string;
};
function RemindersPanel({
  homeId,
  onClose,
}: {
  homeId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const reminders = useQuery<ReminderItem[]>({
    queryKey: ["reminders", homeId],
    queryFn: () => request(`/api/homes/${homeId}/reminders`),
  });
  const [notificationStatus, setNotificationStatus] = useState("");
  const [filter, setFilter] = useState<"pending" | "sent">("pending");
  const [editorOpen, setEditorOpen] = useState(false);
  const [targetType, setTargetType] = useState<ReminderItem["targetType"]>("Task");
  const [targetId, setTargetId] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [draftKey, setDraftKey] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const resource = targetType === "Task" ? "tasks" : "events";
  const targets = useQuery<CalendarItem[]>({
    queryKey: [resource, homeId],
    queryFn: () => request(`/api/homes/${homeId}/${resource}`),
    enabled: editorOpen,
  });
  const availableTargets = (targets.data ?? []).filter((item) => item.status !== "Completed");
  const scheduledAt = new Date(`${date}T${time}:00`);
  const validSchedule = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) &&
    scheduledAt.getTime() > now && toDateKey(scheduledAt) === date;
  const openEditor = () => {
    const suggested = new Date(now + 60 * 60 * 1000);
    setDate(toDateKey(suggested));
    setTime(`${String(suggested.getHours()).padStart(2, "0")}:${String(suggested.getMinutes()).padStart(2, "0")}`);
    setTargetType("Task");
    setTargetId("");
    setDraftKey(newOperationKey("reminder"));
    create.reset();
    setEditorOpen(true);
  };
  const create = useMutation({
    mutationFn: (): Promise<ReminderItem> => request(`/api/homes/${homeId}/reminders`, {
      method: "POST",
      body: JSON.stringify({ targetType, targetId, scheduledAt: scheduledAt.toISOString(), idempotencyKey: draftKey }),
    }),
    onSuccess: async (reminder) => {
      setEditorOpen(false);
      setFilter("pending");
      void qc.invalidateQueries({ queryKey: ["reminders", homeId] });
      if (Platform.OS === "web") return;
      try {
        if (await configureNotifications() === "local") {
          await scheduleLocalReminder(reminder.title, new Date(reminder.scheduledAt), reminder.id);
        }
      } catch {
        setNotificationStatus("Recordatorio guardado. Revisa los permisos de notificaciones del dispositivo.");
      }
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) =>
      queueableRequest(homeId, `/api/homes/${homeId}/reminders/${id}`, {
        method: "DELETE",
      }),
    onSuccess: async (_, id) => {
      await cancelLocalReminder(id);
      qc.invalidateQueries({ queryKey: ["reminders", homeId] });
    },
  });
  const enable = async () => {
    try {
      const mode = await configureNotifications();
      setNotificationStatus(
        mode === "web"
          ? "En web puedes gestionar recordatorios, pero las notificaciones del sistema requieren Android o iOS."
          : mode === "remote"
            ? "Push activado para este dispositivo."
            : "Notificaciones locales activadas. Para push remoto configura el proyecto EAS.",
      );
    } catch (error) {
      Alert.alert("Notificaciones no activadas", messageFrom(error));
    }
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.secondaryHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={styles.backButton}
          onPress={onClose}
        >
          <Text style={styles.backButtonText}>← Volver</Text>
        </Pressable>
        <View>
          <Text style={styles.eyebrow}>AGENDA Y TAREAS</Text>
          <Text style={styles.brand} accessibilityRole="header">Recordatorios</Text>
        </View>
      </View>
      <View style={styles.panelActionRow}>
        <AccessibleButton label="＋ Nuevo recordatorio" style={styles.button} textStyle={styles.buttonText} onPress={openEditor} />
        {Platform.OS !== "web" && <AccessibleButton label="Activar notificaciones" style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={enable} />}
      </View>
      {!!notificationStatus && (
        <Text style={styles.notificationHelp}>{notificationStatus}</Text>
      )}
      {reminders.isLoading ? (
        <ActivityIndicator />
      ) : reminders.isError ? (
        <PanelError message="No se pudieron cargar los recordatorios." onRetry={() => void reminders.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={styles.panelContent}>
          <PanelFilters label="Estado del recordatorio" value={filter} onChange={setFilter} options={[
            ["pending", `Pendientes · ${reminders.data?.filter((item) => !item.sentAt).length ?? 0}`],
            ["sent", `Enviados · ${reminders.data?.filter((item) => !!item.sentAt).length ?? 0}`],
          ]} />
          {cancel.error && <PanelError message={`No se pudo cancelar. ${messageFrom(cancel.error)}`} />}
          {(reminders.data ?? []).filter((reminder) => filter === "sent" ? reminder.sentAt : !reminder.sentAt)
            .sort((a, b) => filter === "sent" ? Date.parse(b.sentAt!) - Date.parse(a.sentAt!) : Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
            .map((reminder) => (
              <View key={reminder.id} style={styles.card}>
                <View style={styles.inventoryHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{reminder.title}</Text>
                    <Text style={styles.panelMeta}>
                      {new Date(reminder.sentAt ?? reminder.scheduledAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}
                      {reminder.sentAt ? " · Enviado" : Date.parse(reminder.scheduledAt) < now ? " · Hora programada pasada" : ""}
                    </Text>
                    {reminder.lastError && (
                      <Text style={styles.reminderError}>El último intento de envío falló.</Text>
                    )}
                  </View>
                  {!reminder.sentAt && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Cancelar ${reminder.title}`}
                      style={styles.expiryAction}
                      disabled={cancel.isPending}
                      onPress={() => confirmDestructiveAction("Cancelar recordatorio", reminder.title, "Quitar aviso", () => cancel.mutate(reminder.id))}
                    >
                      <Text style={styles.expiryActionText}>Cancelar</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            ))}
          {!(reminders.data ?? []).some((reminder) => filter === "sent" ? reminder.sentAt : !reminder.sentAt) && (
            <View style={styles.empty}>
              <Text style={styles.cardTitle}>{filter === "sent" ? "Aún no hay avisos enviados" : "No tienes recordatorios pendientes"}</Text>
            </View>
          )}
        </ScrollView>
      )}
      <Modal visible={editorOpen} transparent animationType="fade" onRequestClose={() => setEditorOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Nuevo recordatorio</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Cerrar recordatorio" style={styles.closeButton} onPress={() => setEditorOpen(false)}>
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.panelEditor}>
              <PanelFilters label="Tipo de recordatorio" value={targetType} onChange={(value) => { setTargetType(value); setTargetId(""); }}
                options={[["Task", "Tarea"], ["Event", "Evento"]]} />
              {targets.isLoading ? <ActivityIndicator /> : targets.isError
                ? <PanelError message="No se pudo cargar la lista." onRetry={() => void targets.refetch()} />
                : availableTargets.length === 0 ? <Text style={styles.panelMeta}>No hay elementos disponibles de este tipo.</Text>
                : <View style={styles.panelChoiceList}>
                  <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
                    {availableTargets.map((item) => (
                      <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ selected: targetId === item.id }}
                        style={[styles.panelChoice, targetId === item.id && styles.panelFilterActive]} onPress={() => setTargetId(item.id)}>
                        <Text style={styles.panelFilterText}>{item.title}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>}
              <Text style={styles.fieldLabel}>Fecha y hora del aviso</Text>
              <DateChoices onChoose={setDate} />
              <QuickChoices label="Elegir hora del aviso" options={commonTimes} value={time} onChoose={setTime} />
              <View style={styles.panelActionRow}>
                <TextInput accessibilityLabel="Fecha del aviso" style={[styles.input, { flex: 1 }]} placeholder="AAAA-MM-DD" value={date} onChangeText={setDate} />
                <TextInput accessibilityLabel="Hora del aviso" style={styles.input} placeholder="HH:MM" value={time} onChangeText={setTime} />
              </View>
              {create.error && <PanelError message={messageFrom(create.error)} />}
            </ScrollView>
            <AccessibleButton label="Guardar recordatorio" style={styles.button} textStyle={styles.buttonText}
              busy={create.isPending} disabled={!validSchedule || !availableTargets.some((item) => item.id === targetId)} onPress={() => create.mutate()} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

type ShoppingItem = {
  id: string;
  productId?: string | null;
  name: string;
  category?: string | null;
  quantity: number;
  unit: string;
  isPurchased: boolean;
  isReceived: boolean;
  actualPrice?: number | null;
};
type ShoppingListItem = { id: string; name: string; createdAt?: string; items: ShoppingItem[] };
const shoppingUnits = ["unidad", "kg", "g", "L", "ml", "paquete", "caja", "botella", "lata", "rollo", "m"] as const;
function matchesShoppingFilter(item: ShoppingItem, filter: "pending" | "receive" | "received" | "all", search: string) {
  const stage = item.isReceived ? "received" : item.isPurchased ? "receive" : "pending";
  return (filter === "all" || stage === filter) && normalizeShoppingName(item.name).includes(normalizeShoppingName(search));
}
function groupShoppingItems(items: ShoppingItem[]) {
  const sections = new Map<string, ShoppingItem[]>();
  for (const item of items) {
    const section = findCatalogProduct(item.name)?.group ?? item.category ?? "Otros productos";
    const group = sections.get(section) ?? [];
    group.push(item);
    sections.set(section, group);
  }
  return [...sections].sort(([a], [b]) => a.localeCompare(b, "es"));
}
function saveShoppingBatch(homeId: string, name: string, items: DraftRows, idempotencyKey: string, sourceListId?: string) {
  return request(`/api/homes/${homeId}/shopping-lists/batch`, {
    method: "POST",
    body: JSON.stringify({ name, items, idempotencyKey, sourceListId }),
  }) as Promise<{ id: string; name: string }>;
}

function ShoppingBoard({
  lists,
  homeId,
  isLoading,
  focusedListId,
  loadFailed,
  today,
  onReload,
}: {
  lists: ShoppingListItem[];
  homeId: string;
  isLoading: boolean;
  focusedListId?: string;
  loadFailed: boolean;
  today: string;
  onReload: () => void;
}) {
  const qc = useQueryClient();
  const { width: shoppingWidth } = useWindowDimensions();
  const showShoppingColumns = shoppingWidth >= 760;
  const [selection, setSelection] = useState<{ id: string; focus?: string }>();
  const [filter, setFilter] = useState<"pending" | "receive" | "received" | "all">("pending");
  const [listSearch, setListSearch] = useState("");
  const [itemActions, setItemActions] = useState<string>();
  const [copy, setCopy] = useState<{ source: ShoppingListItem; key: string }>();
  const [receiptKey, setReceiptKey] = useState<string>();
  const [shoppingNotice, setShoppingNotice] = useState("");
  const selectedList = lists.find((list) => list.id === (selection?.focus === focusedListId && selection ? selection.id : focusedListId)) ?? lists[0];
  const chooseList = (id: string) => {
    setSelection({ id, focus: focusedListId });
    setFilter("pending");
    setListSearch("");
    setItemActions(undefined);
  };
  const stockForShopping = useQuery<ProductItem[]>({
    queryKey: ["products", homeId],
    queryFn: () => request(`/api/homes/${homeId}/products`),
    enabled: !!copy || !!receiptKey,
  });
  const copyList = useMutation({
    mutationFn: ({ name, rows, draft }: { name: string; rows: DraftRows; draft: NonNullable<typeof copy> }) =>
      saveShoppingBatch(homeId, name, rows, draft.key, draft.source.id),
    onSuccess: async (created) => {
      await qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      chooseList(created.id);
      setCopy(undefined);
      setShoppingNotice(`Lista «${created.name}» creada.`);
    },
  });
  const [activeList, setActiveList] = useState<string>();
  const [itemName, setItemName] = useState("");
  const [itemQuantity, setItemQuantity] = useState("1");
  const [itemUnit, setItemUnit] = useState<(typeof shoppingUnits)[number]>(
    "unidad",
  );
  const [purchaseTarget, setPurchaseTarget] = useState<{
    listId: string;
    item: ShoppingItem;
  }>();
  const [editTarget, setEditTarget] = useState<{
    listId: string;
    item: ShoppingItem;
  }>();
  const [editItemName, setEditItemName] = useState("");
  const [editItemQuantity, setEditItemQuantity] = useState("1");
  const [editItemUnit, setEditItemUnit] = useState("unidad");
  const [purchasePrice, setPurchasePrice] = useState("");
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
  const addItem = useMutation({
    mutationFn: ({
      name,
      quantity,
      unit,
      category,
    }: {
      name: string;
      quantity: number;
      unit: string;
      category?: string | null;
    }) =>
      request(`/api/homes/${homeId}/shopping-lists/${activeList}/items`, {
        method: "POST",
        body: JSON.stringify({ name, quantity, unit, category: category ?? findCatalogProduct(name)?.category }),
      }),
    onSuccess: () => {
      setItemName("");
      setItemQuantity("1");
      setItemUnit("unidad");
      return refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudo añadir el producto", messageFrom(error)),
  });
  const toggle = useMutation({
    mutationFn: ({
      listId,
      item,
      isPurchased,
      actualPrice,
    }: {
      listId: string;
      item: ShoppingItem;
      isPurchased: boolean;
      actualPrice?: number | null;
    }) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/shopping-lists/${listId}/items/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            isPurchased,
            actualPrice,
            budgetCategory: "Alimentación y supermercado",
          }),
        },
      ),
    onSuccess: (result) => {
      setPurchaseTarget(undefined);
      setPurchasePrice("");
      refresh();
      qc.invalidateQueries({ queryKey: ["budget", homeId] });
      qc.invalidateQueries({ queryKey: ["products", homeId] });
      qc.invalidateQueries({ queryKey: ["alerts", homeId] });
      if (result?.queued) setShoppingNotice("El cambio se sincronizará cuando vuelva la conexión.");
    },
  });
  const updateItem = useMutation({
    mutationFn: ({
      listId,
      item,
      name,
      quantity,
      unit,
    }: {
      listId: string;
      item: ShoppingItem;
      name: string;
      quantity: number;
      unit: string;
    }) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/shopping-lists/${listId}/items/${item.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            isPurchased: item.isPurchased,
            actualPrice: item.actualPrice ?? null,
            name,
            quantity,
            unit,
          }),
        },
      ),
    onSuccess: () => {
      setEditTarget(undefined);
      refresh();
      qc.invalidateQueries({ queryKey: ["budget", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo modificar el producto", messageFrom(error)),
  });
  const removeItem = useMutation({
    mutationFn: ({ listId, itemId }: { listId: string; itemId: string }) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/shopping-lists/${listId}/items/${itemId}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ["budget", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo borrar el producto", messageFrom(error)),
  });
  const removeList = useMutation({
    mutationFn: (listId: string) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/shopping-lists/${listId}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ["budget", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo eliminar la lista", messageFrom(error)),
  });
  const receive = useMutation({
    mutationFn: (listId: string) =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/shopping-lists/${listId}/receive`,
        {
          method: "POST",
          body: JSON.stringify({
            idempotencyKey: `receipt-${Date.now()}-${Math.random()}`,
          }),
        },
      ),
    onSuccess: (result) => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["products", homeId] });
      void qc.invalidateQueries({ queryKey: ["alerts", homeId] });
      setShoppingNotice(result?.queued ? "La recepción se sincronizará cuando vuelva la conexión." : "Compra recibida y añadida al inventario.");
    },
  });
  const activeItemNames =
    lists
      .find((list) => list.id === activeList)
      ?.items.map((item) => item.name) ?? [];
  const customAlreadyAdded =
    !!itemName.trim() && hasShoppingItem(activeItemNames, itemName);
  const numericEditItemQuantity = Number(editItemQuantity.replace(",", "."));
  const validEditItem =
    !!editItemName.trim() &&
    !!editItemUnit.trim() &&
    Number.isFinite(numericEditItemQuantity) &&
    numericEditItemQuantity > 0;
  const numericItemQuantity = Number(itemQuantity.replace(",", "."));
  const validItemQuantity = Number.isFinite(numericItemQuantity) && numericItemQuantity > 0;
  const toggleShoppingItem = (listId: string, item: ShoppingItem) => {
    if (item.isPurchased) {
      if (item.isReceived)
        Alert.alert(
          "Producto ya recibido",
          "Este producto ya se añadió al inventario y no puede desmarcarse.",
        );
      else
        toggle.mutate({
          listId,
          item,
          isPurchased: false,
          actualPrice: null,
        });
    } else toggle.mutate({ listId, item, isPurchased: true });
  };
  const purchasedCount = selectedList?.items.filter((item) => item.isPurchased).length ?? 0;
  const receiveCount = selectedList?.items.filter((item) => item.isPurchased && !item.isReceived).length ?? 0;
  const scanReceiptButton = <AccessibleButton label="Escanear ticket" style={styles.secondaryButton}
    textStyle={styles.secondaryButtonText} onPress={() => setReceiptKey(newOperationKey("receipt"))} />;
  const receiptDialog = receiptKey && <ReceiptReviewDialog key={receiptKey} today={today}
    inventoryNames={(stockForShopping.data ?? []).map((product) => product.name)}
    scan={(form) => request(`/api/homes/${homeId}/shopping-lists/receipt-scan`, { method: "POST", body: form })
      .catch((error) => { throw new Error(messageFrom(error)); })}
    confirm={(receipt) => request(`/api/homes/${homeId}/shopping-lists/receipt-imports`, {
      method: "POST", body: JSON.stringify({ ...receipt, creationKey: receiptKey }),
    }).catch((error) => { throw new Error(messageFrom(error)); })}
    onDone={async ({ id, totalPaid }) => {
      await qc.invalidateQueries({ queryKey: ["shopping-lists", homeId] });
      chooseList(id);
      setFilter("received");
      setReceiptKey(undefined);
      for (const resource of ["products", "alerts", "budget", "recipe-suggestions"]) {
        void qc.invalidateQueries({ queryKey: [resource, homeId] });
      }
      setShoppingNotice(`Ticket registrado. Inventario actualizado y gasto de ${totalPaid.toLocaleString("es-ES", { style: "currency", currency: "EUR" })}.`);
    }}
    onClose={() => setReceiptKey(undefined)} />;
  if (isLoading) return <ActivityIndicator />;
  if (loadFailed) return <PanelError message="No se pudieron cargar las listas." onRetry={onReload} />;
  if (!lists.length)
    return (
      <>
        <View style={styles.empty}>
          <Text style={styles.cardTitle}>No hay listas</Text>
          {scanReceiptButton}
        </View>
        {receiptDialog}
      </>
    );
  return (
    <>
      {receiptDialog}
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 40 }}>
        {!!shoppingNotice && <Text accessibilityLiveRegion="polite" style={styles.panelMeta}>{shoppingNotice}</Text>}
        {scanReceiptButton}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}
          style={styles.shoppingListSelector} contentContainerStyle={styles.secondaryAccess}>
          {lists.map((list) => (
            <Pressable key={list.id} accessibilityRole="button" accessibilityLabel={`Ver lista ${list.name}`}
              aria-selected={list.id === selectedList?.id}
              style={[styles.inventoryCategoryChip, list.id === selectedList?.id && styles.inventoryCategoryChipActive]}
              onPress={() => chooseList(list.id)}>
              <Text style={styles.inventoryCategoryChipText}>{list.name}</Text>
              {!!list.createdAt && <Text style={styles.panelMeta}>{new Date(list.createdAt).toLocaleDateString("es-ES")}</Text>}
            </Pressable>
          ))}
        </ScrollView>
        {[selectedList].filter((list): list is ShoppingListItem => !!list).map((list) => (
          <View key={list.id} style={[styles.card, styles.shoppingListSurface]}>
            <View style={[styles.shoppingListHeader, showShoppingColumns && styles.inventoryHeader]}>
              <View style={showShoppingColumns ? { flex: 1, minWidth: 0 } : undefined}>
                <Text style={styles.shoppingListTitle} accessibilityRole="header">{list.name}</Text>
                <Text style={styles.panelMeta}>
                  {purchasedCount} de {list.items.length} comprados · {receiveCount} por recibir
                </Text>
              </View>
              <View style={[styles.shoppingListActions, showShoppingColumns && styles.shoppingListActionsWide]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Añadir producto a ${list.name}`}
                  style={styles.smallPrimaryButton}
                  onPress={() => setActiveList(list.id)}
                >
                  <Text style={styles.smallPrimaryText}>＋ Producto</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={`Repetir lista ${list.name}`}
                  style={styles.shoppingEditButton} disabled={!list.items.length}
                  onPress={() => { copyList.reset(); setCopy({ source: list, key: newOperationKey("shopping-copy") }); }}>
                  <Text style={styles.shoppingEditText}>Repetir lista</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Eliminar lista ${list.name}`}
                  style={styles.shoppingListDeleteButton}
                  disabled={removeList.isPending}
                  onPress={() =>
                    confirmDestructiveAction(
                      "Eliminar lista",
                      `¿Quieres eliminar “${list.name}” completa?`,
                      "Eliminar",
                      () => removeList.mutate(list.id),
                    )
                  }
                >
                  <Text style={styles.shoppingListDeleteText}>Eliminar</Text>
                </Pressable>
              </View>
            </View>
            {!!list.items.length && <View accessibilityRole="progressbar"
              accessibilityLabel={`Progreso de ${list.name}`}
              aria-valuemin={0} aria-valuemax={list.items.length} aria-valuenow={purchasedCount}
              style={styles.shoppingProgressTrack}>
              <View style={[styles.shoppingProgressFill, { width: `${100 * purchasedCount / list.items.length}%` }]} />
            </View>}
            <PanelFilters label="Mostrar productos de compra" value={filter} onChange={setFilter}
              options={[["pending", "Pendientes"], ["receive", "Por recibir"], ["received", "Recibidos"], ["all", "Todos"]]} />
            {list.items.length >= 5 && <TextInput accessibilityLabel="Buscar en la lista de compra" style={styles.input}
              placeholder="Buscar producto…" value={listSearch} onChangeText={setListSearch} />}
            {(toggle.error || receive.error) && <PanelError message={messageFrom(toggle.error ?? receive.error)} />}
            {!!receiveCount && (
              <AccessibleButton
                label="Confirmar entrada en casa"
                busy={receive.isPending}
                style={styles.receiveButton}
                textStyle={styles.receiveButtonText}
                onPress={() => receive.mutate(list.id)}
              />
            )}
            {!list.items.some((item) => matchesShoppingFilter(item, filter, listSearch)) && (
              <Text style={styles.panelMeta}>{filter === "pending" && !listSearch ? "Nada pendiente de comprar." : "No hay productos en esta vista."}</Text>
            )}
            {groupShoppingItems(list.items.filter((item) => matchesShoppingFilter(item, filter, listSearch))).map(([section, rows]) => (
              <View key={section} style={styles.shoppingSection}>
                <View style={styles.shoppingSectionHeader}>
                  <Text style={styles.shoppingSectionTitle} accessibilityRole="header">{section}</Text>
                  <Text style={styles.shoppingSectionCount}>{rows.length}</Text>
                </View>
                {rows.map((item) => (
                  <View key={item.id} style={styles.shoppingCompactItem}>
                    <View style={styles.shoppingCompactRow}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.isPurchased ? `${item.isReceived ? "Recibido" : "Desmarcar"} ${item.name}${item.isReceived ? "" : " como comprado"}`
                          : `Marcar ${item.name} como comprado`}
                        disabled={toggle.isPending || item.isReceived}
                        style={styles.shoppingCheckTarget}
                        onPress={() => toggleShoppingItem(list.id, item)}
                      >
                        <View style={[styles.shoppingTick, item.isPurchased && styles.shoppingTickDone]}>
                          <Text style={styles.shoppingTickText}>{item.isPurchased ? "✓" : ""}</Text>
                        </View>
                      </Pressable>
                      <View style={styles.shoppingCompactDetails}>
                        <Text style={[styles.shoppingName, item.isReceived && styles.completedText]}>{item.name}</Text>
                        <Text style={styles.shoppingRowMeta}>
                          {item.quantity} {item.unit}
                          {item.actualPrice != null ? ` · ${item.actualPrice.toFixed(2)} €` : ""}
                          {item.isReceived ? " · En inventario" : item.isPurchased ? " · Por recibir" : ""}
                        </Text>
                      </View>
                      {item.isPurchased && !item.isReceived && (
                        <Pressable accessibilityRole="button" accessibilityLabel={`Anotar precio de ${item.name}`}
                          style={styles.shoppingCompactAction} onPress={() => {
                            toggle.reset();
                            setPurchaseTarget({ listId: list.id, item });
                            setPurchasePrice(item.actualPrice != null ? String(item.actualPrice).replace(".", ",") : "");
                          }}>
                          <Text style={styles.shoppingEditText}>Precio</Text>
                        </Pressable>
                      )}
                      {!item.isReceived && <Pressable accessibilityRole="button" accessibilityLabel={`Opciones de compra de ${item.name}`}
                        aria-expanded={itemActions === item.id} style={styles.shoppingCompactAction}
                        onPress={() => setItemActions((current) => current === item.id ? undefined : item.id)}>
                        <Text style={styles.shoppingEditText}>···</Text>
                      </Pressable>}
                    </View>
                    {!item.isReceived && itemActions === item.id && (
                      <View style={styles.shoppingInlineActions}>
                        <AccessibleButton label={`Editar ${item.name}`} style={styles.shoppingEditButton}
                          textStyle={styles.shoppingEditText} disabled={updateItem.isPending}
                          onPress={() => {
                            setEditTarget({ listId: list.id, item });
                            setEditItemName(item.name);
                            setEditItemQuantity(String(item.quantity));
                            setEditItemUnit(item.unit);
                          }}><Text style={styles.shoppingEditText}>Editar</Text></AccessibleButton>
                        <AccessibleButton label={`Borrar ${item.name}`} style={styles.shoppingDeleteButton}
                          textStyle={styles.shoppingDeleteText} disabled={removeItem.isPending}
                          onPress={() => confirmDestructiveAction(
                            "Borrar producto", `¿Quieres quitar «${item.name}» de esta lista?`, "Borrar",
                            () => removeItem.mutate({ listId: list.id, itemId: item.id }),
                          )}><Text style={styles.shoppingDeleteText}>Quitar</Text></AccessibleButton>
                      </View>
                    )}
                  </View>
                ))}
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
      {copy && (
        stockForShopping.isPending ? (
          <Modal visible transparent onRequestClose={() => setCopy(undefined)}>
            <View style={styles.modalBackdrop}><View style={styles.modalCard}>
              <ActivityIndicator />
              <Text style={styles.panelMeta}>Consultando el inventario…</Text>
              <AccessibleButton label="Cancelar" style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={() => setCopy(undefined)} />
            </View></View>
          </Modal>
        ) : (
          <ShoppingDraft key={copy.key} name={`${copy.source.name.slice(0, 111)} · copia`}
            rows={copy.source.items} inventory={stockForShopping.data ?? []} busy={copyList.isPending}
            error={copyList.error ? messageFrom(copyList.error) : stockForShopping.isError ? "No se pudo consultar el stock. Puedes revisar los productos manualmente." : undefined}
            onClose={() => setCopy(undefined)}
            onSave={(name, rows) => copyList.mutate({ name, rows, draft: copy })}
          />
        )
      )}
      <Modal
        visible={!!activeList}
        transparent
        animationType="fade"
        onRequestClose={() => setActiveList(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.shoppingPresetModal]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Añadir productos</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar selector de compras"
                style={styles.closeButton}
                onPress={() => setActiveList(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.shoppingPresetContent} keyboardShouldPersistTaps="handled">
              <Text style={styles.shoppingPresetHelp}>
                Toca un producto del catálogo para añadirlo con la cantidad y la unidad elegidas.
              </Text>
              <Text style={styles.fieldLabel}>
                Cantidad del siguiente producto
              </Text>
              <View style={styles.shoppingQuantityRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reducir cantidad"
                style={styles.shoppingQuantityButton}
                onPress={() =>
                  setItemQuantity(
                    String(Math.max(0.1, (numericItemQuantity || 1) - 1)),
                  )
                }
              >
                <Text style={styles.shoppingQuantityButtonText}>−</Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Cantidad del producto"
                style={styles.shoppingQuantityInput}
                keyboardType="decimal-pad"
                value={itemQuantity}
                onChangeText={setItemQuantity}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Aumentar cantidad"
                style={styles.shoppingQuantityButton}
                onPress={() =>
                  setItemQuantity(String((numericItemQuantity || 0) + 1))
                }
              >
                <Text style={styles.shoppingQuantityButtonText}>＋</Text>
              </Pressable>
              </View>
              <QuickChoices label={`Unidad · ${itemUnit}`} options={shoppingUnits} value={itemUnit}
                onChoose={(unit) => { const selected = shoppingUnits.find((option) => option === unit); if (selected) setItemUnit(selected); }} />
              <QuickChoices
                label="Repetir un artículo de tus listas"
                options={lists.flatMap((list) => list.items)
                  .filter((item) => !hasShoppingItem(activeItemNames, item.name))
                  .map((item) => item.name)}
                onChoose={(name) => {
                  const previous = lists.flatMap((list) => list.items).find((item) => item.name === name);
                  if (previous && !addItem.isPending && !hasShoppingItem(activeItemNames, name)) {
                    addItem.mutate({ name, quantity: previous.quantity, unit: previous.unit, category: previous.category });
                  }
                }}
              />
              <CatalogPicker label="Catálogo de compras" keepOpen
                addedNames={activeItemNames} disabled={!validItemQuantity || addItem.isPending}
                onChoose={(product) => addItem.mutate({ name: product.name, quantity: numericItemQuantity, unit: itemUnit, category: product.category })}
              />
            <Text style={styles.fieldLabel}>Otro producto</Text>
            <TextInput
              style={styles.input}
              placeholder="Ej. Leche"
              value={itemName}
              onChangeText={setItemName}
            />
            {customAlreadyAdded && (
              <Text style={styles.shoppingDuplicate}>
                Este producto ya está en la lista.
              </Text>
            )}
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => setActiveList(undefined)}
              >
                <Text style={styles.secondaryButtonText}>Terminar</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.button,
                  (!itemName.trim() ||
                    customAlreadyAdded ||
                    !validItemQuantity ||
                    addItem.isPending) &&
                    styles.disabledButton,
                ]}
                disabled={
                  !itemName.trim() ||
                  customAlreadyAdded ||
                  !validItemQuantity ||
                  addItem.isPending
                }
                onPress={() =>
                  addItem.mutate({
                    name: itemName.trim(),
                    quantity: numericItemQuantity,
                    unit: itemUnit,
                  })
                }
              >
                <Text style={styles.buttonText}>
                  {addItem.isPending ? "Añadiendo…" : "Añadir"}
                </Text>
              </Pressable>
            </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!editTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setEditTarget(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Modificar producto</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar edición del producto"
                style={styles.closeButton}
                onPress={() => setEditTarget(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.panelEditor} keyboardShouldPersistTaps="handled">
            <Text style={styles.fieldLabel}>Nombre</Text>
            <TextInput
              autoFocus
              accessibilityLabel="Nombre del producto"
              style={styles.input}
              value={editItemName}
              onChangeText={setEditItemName}
            />
            <Text style={styles.fieldLabel}>Cantidad</Text>
            <View style={styles.shoppingQuantityRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reducir cantidad del producto"
                style={styles.shoppingQuantityButton}
                onPress={() =>
                  setEditItemQuantity(
                    String(Math.max(0.1, (numericEditItemQuantity || 1) - 1)),
                  )
                }
              >
                <Text style={styles.shoppingQuantityButtonText}>−</Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Cantidad editada del producto"
                style={styles.shoppingQuantityInput}
                keyboardType="decimal-pad"
                value={editItemQuantity}
                onChangeText={setEditItemQuantity}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Aumentar cantidad del producto"
                style={styles.shoppingQuantityButton}
                onPress={() =>
                  setEditItemQuantity(
                    String((numericEditItemQuantity || 0) + 1),
                  )
                }
              >
                <Text style={styles.shoppingQuantityButtonText}>＋</Text>
              </Pressable>
            </View>
            <Text style={styles.fieldLabel}>Unidad</Text>
            <QuickChoices label={`Unidad · ${editItemUnit}`} options={shoppingUnits} value={editItemUnit} onChoose={setEditItemUnit} />
            <TextInput
              accessibilityLabel="Unidad personalizada del producto"
              style={styles.input}
              placeholder="Otra unidad, por ejemplo cajas"
              value={editItemUnit}
              onChangeText={setEditItemUnit}
            />
            </ScrollView>
            <View style={styles.modalActions}>
              <AccessibleButton
                label="Cancelar"
                style={styles.secondaryButton}
                textStyle={styles.secondaryButtonText}
                onPress={() => setEditTarget(undefined)}
              />
              <AccessibleButton
                label="Guardar cambios"
                busy={updateItem.isPending}
                disabled={!editTarget || !validEditItem}
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() =>
                  editTarget &&
                  updateItem.mutate({
                    ...editTarget,
                    name: editItemName.trim(),
                    quantity: numericEditItemQuantity,
                    unit: editItemUnit.trim(),
                  })
                }
              />
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!purchaseTarget}
        transparent
        animationType="fade"
        onRequestClose={() => setPurchaseTarget(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Anotar precio</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar registro de compra"
                style={styles.closeButton}
                onPress={() => setPurchaseTarget(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>
              {purchaseTarget?.item.name}. Este importe aparecerá
              automáticamente en Presupuesto.
            </Text>
            <Text style={styles.fieldLabel}>Precio total pagado</Text>
            <TextInput
              autoFocus
              style={styles.input}
              accessibilityLabel="Precio total pagado"
              placeholder="Ej. 12,50"
              keyboardType="decimal-pad"
              value={purchasePrice}
              onChangeText={setPurchasePrice}
            />
            {toggle.error && <PanelError message={messageFrom(toggle.error)} />}
            <View style={styles.modalActions}>
              <AccessibleButton
                label="Cancelar"
                style={styles.secondaryButton}
                textStyle={styles.secondaryButtonText}
                onPress={() => setPurchaseTarget(undefined)}
              />
              <AccessibleButton
                label="Guardar precio"
                busy={toggle.isPending}
                disabled={
                  !purchaseTarget ||
                  !purchasePrice.trim() ||
                  !Number.isFinite(Number(purchasePrice.replace(",", "."))) ||
                  Number(purchasePrice.replace(",", ".")) < 0
                }
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() =>
                  purchaseTarget &&
                  toggle.mutate({
                    ...purchaseTarget,
                    isPurchased: true,
                    actualPrice: Number(purchasePrice.replace(",", ".")),
                  })
                }
              />
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

type BudgetEntryItem = {
  id: string;
  type: "Income" | "Expense";
  category: string;
  description: string;
  amount: number;
  occurredOn: string;
  notes?: string | null;
  shoppingListItemId?: string | null;
};
type BudgetCategoryTotal = {
  category: string;
  total: number;
  entries: number;
};
type MonthlyBudget = {
  month: string;
  currency: "EUR";
  totalIncome: number;
  totalExpenses: number;
  savings: number;
  expenseCategories: BudgetCategoryTotal[];
  entries: BudgetEntryItem[];
};
const incomeCategories = [
  "Nómina",
  "Trabajo autónomo",
  "Pensión",
  "Prestaciones y ayudas",
  "Alquileres",
  "Inversiones",
  "Reembolsos",
  "Regalos",
  "Otros ingresos",
];
const expenseCategories = [
  "Vivienda",
  "Alimentación y supermercado",
  "Restaurantes y comida fuera",
  "Suministros",
  "Telecomunicaciones",
  "Transporte",
  "Salud",
  "Educación",
  "Hijos",
  "Mascotas",
  "Seguros",
  "Deudas y préstamos",
  "Impuestos y tasas",
  "Ropa y cuidado personal",
  "Hogar y mantenimiento",
  "Ocio y cultura",
  "Viajes",
  "Suscripciones",
  "Regalos y donaciones",
  "Otros gastos",
];
const customBudgetCategory = "Otra categoría";
const budgetConcepts = {
  Income: [
    ["Nómina", "Nómina"], ["Factura de cliente", "Trabajo autónomo"], ["Pensión", "Pensión"],
    ["Ayuda", "Prestaciones y ayudas"], ["Reembolso", "Reembolsos"],
  ],
  Expense: [
    ["Alquiler", "Vivienda"], ["Hipoteca", "Vivienda"], ["Compra semanal", "Alimentación y supermercado"],
    ["Luz", "Suministros"], ["Agua", "Suministros"], ["Gas", "Suministros"],
    ["Internet", "Telecomunicaciones"], ["Combustible", "Transporte"], ["Farmacia", "Salud"],
    ["Veterinario", "Mascotas"], ["Seguro del hogar", "Seguros"],
  ],
} as const;
const formatMoney = (amount: number) =>
  new Intl.NumberFormat("es-ES", {
    style: "currency",
    currency: "EUR",
  }).format(amount);
const shiftBudgetMonth = (month: string, delta: number) => {
  const date = new Date(`${month}-01T12:00:00`);
  date.setMonth(date.getMonth() + delta);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};

function BudgetPanel({
  homeId,
  onClose,
}: {
  homeId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const currentDate = toDateKey(new Date());
  const [month, setMonth] = useState(currentDate.slice(0, 7));
  const [entryType, setEntryType] = useState<"Income" | "Expense">("Expense");
  const [entryOpen, setEntryOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetEntryItem>();
  const [entryFilter, setEntryFilter] = useState<"all" | "Income" | "Expense">("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [budgetSearch, setBudgetSearch] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(currentDate);
  const [category, setCategory] = useState(expenseCategories[0]);
  const [customCategory, setCustomCategory] = useState("");
  const [notes, setNotes] = useState("");
  const budget = useQuery<MonthlyBudget>({
    queryKey: ["budget", homeId, month],
    queryFn: () =>
      request(
        `/api/homes/${homeId}/budget?month=${encodeURIComponent(month)}`,
      ),
  });
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["budget", homeId] });
  const createEntry = useMutation({
    mutationFn: () => {
      const finalCategory =
        category === customBudgetCategory ? customCategory.trim() : category;
      return request(`/api/homes/${homeId}/budget/entries${editing ? `/${editing.id}` : ""}`, {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify({
          type: entryType,
          category: finalCategory,
          description: description.trim(),
          amount: Number(amount.replace(",", ".")),
          occurredOn,
          notes: notes.trim() || null,
        }),
      });
    },
    onSuccess: () => {
      setEntryOpen(false);
      setMonth(occurredOn.slice(0, 7));
      setEntryFilter("all");
      setCategoryFilter("");
      setBudgetSearch("");
      refresh();
    },
  });
  const removeEntry = useMutation({
    mutationFn: (entryId: string) =>
      request(`/api/homes/${homeId}/budget/entries/${entryId}`, {
        method: "DELETE",
      }),
    onSuccess: refresh,
  });
  const openEntry = (type: "Income" | "Expense", entry?: BudgetEntryItem) => {
    const categories = type === "Income" ? incomeCategories : expenseCategories;
    const usesCustomCategory = entry !== undefined && !categories.includes(entry.category);
    createEntry.reset();
    setEditing(entry);
    setEntryType(type);
    setDescription(entry?.description ?? "");
    setAmount(entry ? String(entry.amount).replace(".", ",") : "");
    setOccurredOn(
      entry?.occurredOn ?? (month === currentDate.slice(0, 7) ? currentDate : `${month}-01`),
    );
    setCategory(usesCustomCategory ? customBudgetCategory : entry?.category ?? categories[0]);
    setCustomCategory(usesCustomCategory ? entry.category : "");
    setNotes(entry?.notes ?? "");
    setEntryOpen(true);
  };
  const matchingEntries = (budget.data?.entries ?? []).filter((entry) =>
    (entryFilter === "all" || entry.type === entryFilter) &&
    (!categoryFilter || entry.category === categoryFilter) &&
    `${entry.description} ${entry.category} ${entry.notes ?? ""}`.toLocaleLowerCase("es-ES")
      .includes(budgetSearch.trim().toLocaleLowerCase("es-ES")));
  const changeMonth = (nextMonth: string) => {
    setMonth(nextMonth);
    setCategoryFilter("");
  };
  const availableCategories =
    entryType === "Income" ? incomeCategories : expenseCategories;
  const finalCategory =
    category === customBudgetCategory ? customCategory.trim() : category;
  const numericAmount = Number(amount.replace(",", "."));
  const validEntry =
    description.trim().length > 0 &&
    finalCategory.length > 0 &&
    numericAmount > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(occurredOn);

  const renderEntry = (entry: BudgetEntryItem) => (
    <View key={entry.id} style={styles.budgetEntryRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.budgetEntryTitle}>{entry.description}</Text>
        <Text style={styles.panelMeta}>
          {readableDate(entry.occurredOn)} · {entry.category}
          {entry.shoppingListItemId ? " · Vinculado a Compras" : ""}
        </Text>
        {!!entry.notes && <Text style={styles.budgetNotes}>{entry.notes}</Text>}
      </View>
      <Text
        style={[
          styles.budgetEntryAmount,
          entry.type === "Income"
            ? styles.budgetPositive
            : styles.budgetNegative,
        ]}
      >
        {entry.type === "Income" ? "+" : "−"}
        {formatMoney(entry.amount)}
      </Text>
      {!entry.shoppingListItemId && <View style={styles.budgetEntryActions}>
        <AccessibleButton label={`Editar ${entry.description}`}
          style={styles.secondaryButton} textStyle={styles.secondaryButtonText}
          onPress={() => openEntry(entry.type, entry)}><Text style={styles.secondaryButtonText}>Editar</Text></AccessibleButton>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Eliminar ${entry.description}`}
          style={styles.budgetDelete}
          onPress={() =>
            confirmDestructiveAction(
              "Eliminar movimiento",
              `Se eliminará “${entry.description}”.`,
              "Eliminar",
              () => removeEntry.mutate(entry.id),
            )
          }
        >
          <Text style={styles.budgetDeleteText}>×</Text>
        </Pressable>
      </View>}
    </View>
  );

  return (
    <>
      <View style={styles.secondaryHeader}>
        <AccessibleButton
          label="Volver"
          style={styles.backButton}
          textStyle={styles.backButtonText}
          onPress={onClose}
        />
        <View>
          <Text style={styles.eyebrow}>ECONOMÍA DEL HOGAR</Text>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Presupuesto
          </Text>
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.budgetContent}>
        <View style={styles.budgetMonthNavigation}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mes anterior"
            style={styles.budgetMonthButton}
            onPress={() => changeMonth(shiftBudgetMonth(month, -1))}
          >
            <Text style={styles.budgetMonthButtonText}>‹</Text>
          </Pressable>
          <Text style={styles.budgetMonthTitle}>
            {new Date(`${month}-01T12:00:00`).toLocaleDateString("es-ES", {
              month: "long",
              year: "numeric",
            })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mes siguiente"
            style={styles.budgetMonthButton}
            onPress={() => changeMonth(shiftBudgetMonth(month, 1))}
          >
            <Text style={styles.budgetMonthButtonText}>›</Text>
          </Pressable>
        </View>
        {budget.isLoading ? (
          <ActivityIndicator />
        ) : budget.isError ? (
          <PanelError message="No se pudo cargar el presupuesto." onRetry={() => void budget.refetch()} />
        ) : (
          <>
            {month !== currentDate.slice(0, 7) && <AccessibleButton label="Volver a este mes" style={styles.secondaryButton} textStyle={styles.secondaryButtonText}
              onPress={() => changeMonth(currentDate.slice(0, 7))} />}
            <View style={styles.budgetSummaryGrid}>
              <View style={[styles.budgetSummaryCard, styles.budgetIncomeCard]}>
                <Text style={styles.budgetSummaryLabel}>Ingresos</Text>
                <Text style={styles.budgetSummaryValue}>
                  {formatMoney(budget.data?.totalIncome ?? 0)}
                </Text>
              </View>
              <View style={[styles.budgetSummaryCard, styles.budgetExpenseCard]}>
                <Text style={styles.budgetSummaryLabel}>Gastos</Text>
                <Text style={styles.budgetSummaryValue}>
                  {formatMoney(budget.data?.totalExpenses ?? 0)}
                </Text>
              </View>
              <View style={[styles.budgetSummaryCard, styles.budgetSavingsCard]}>
                <Text style={styles.budgetSummaryLabel}>Ahorro del mes</Text>
                <Text
                  style={[
                    styles.budgetSavingsValue,
                    (budget.data?.savings ?? 0) < 0 && styles.budgetNegative,
                  ]}
                >
                  {formatMoney(budget.data?.savings ?? 0)}
                </Text>
              </View>
            </View>
            <View style={styles.budgetActions}>
              <AccessibleButton
                label="＋ Añadir ingreso"
                style={styles.budgetIncomeButton}
                textStyle={styles.budgetActionText}
                onPress={() => openEntry("Income")}
              />
              <AccessibleButton
                label="＋ Añadir gasto"
                style={styles.budgetExpenseButton}
                textStyle={styles.budgetActionText}
                onPress={() => openEntry("Expense")}
              />
            </View>
            {!!budget.data?.expenseCategories.length && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Gastos por categoría</Text>
                {budget.data.expenseCategories.map((item) => (
                    <Pressable key={item.category} accessibilityRole="button"
                      accessibilityState={{ selected: categoryFilter === item.category }}
                      style={styles.budgetCategoryRow} onPress={() => {
                        setCategoryFilter((current) => current === item.category ? "" : item.category);
                        setEntryFilter("Expense");
                      }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.budgetEntryTitle}>{item.category}</Text>
                      <Text style={styles.panelMeta}>
                        {item.entries} {item.entries === 1 ? "movimiento" : "movimientos"}
                      </Text>
                      <View style={styles.budgetCategoryTrack} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        <View style={[styles.budgetCategoryFill, { width: `${item.total / Math.max(budget.data?.totalExpenses ?? 0, item.total) * 100}%` }]} />
                      </View>
                    </View>
                    <Text style={styles.budgetCategoryTotal}>
                      {formatMoney(item.total)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={styles.card}>
              <View style={styles.panelToolbar}>
                <Text style={styles.cardTitle}>Movimientos</Text>
                <PanelFilters label="Tipo de movimiento" value={entryFilter} onChange={(value) => { setEntryFilter(value); setCategoryFilter(""); }}
                  options={[["all", "Todos"], ["Income", "Ingresos"], ["Expense", "Gastos"]]} />
                {categoryFilter !== "" && <AccessibleButton label={`Quitar filtro: ${categoryFilter}`} style={styles.secondaryButton} textStyle={styles.secondaryButtonText} onPress={() => setCategoryFilter("")} />}
                <TextInput accessibilityLabel="Buscar movimientos" placeholder="Buscar por concepto o categoría" style={styles.input} value={budgetSearch} onChangeText={setBudgetSearch} />
              </View>
              {removeEntry.error && <PanelError message={`No se pudo eliminar. ${messageFrom(removeEntry.error)}`} />}
              {matchingEntries.length ? matchingEntries.map(renderEntry) : <Text style={styles.panelMeta}>No hay movimientos en esta vista.</Text>}
            </View>
          </>
        )}
      </ScrollView>
      <Modal
        visible={entryOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setEntryOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editing ? "Editar movimiento" : entryType === "Income" ? "Añadir ingreso" : "Añadir gasto"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar movimiento"
                style={styles.closeButton}
                onPress={() => setEntryOpen(false)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
              <QuickChoices
                label="Conceptos habituales y del mes"
                options={[
                  ...(budget.data?.entries ?? []).filter((entry) => entry.type === entryType).map((entry) => entry.description),
                  ...budgetConcepts[entryType].map(([name]) => name),
                ]}
                onChoose={(name) => {
                  setDescription(name);
                  const previous = budget.data?.entries.find((entry) => entry.type === entryType && entry.description === name);
                  const suggested = previous?.category ?? budgetConcepts[entryType].find(([concept]) => concept === name)?.[1];
                  if (!suggested) return;
                  const builtIn = availableCategories.includes(suggested);
                  setCategory(builtIn ? suggested : customBudgetCategory);
                  setCustomCategory(builtIn ? "" : suggested);
                }}
              />
              <Text style={styles.fieldLabel}>Concepto</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Concepto del movimiento"
                placeholder={
                  entryType === "Income" ? "Ej. Nómina de diciembre" : "Ej. Alquiler"
                }
                value={description}
                onChangeText={setDescription}
              />
              <Text style={styles.fieldLabel}>Importe</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Importe del movimiento"
                placeholder="0,00"
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={setAmount}
              />
              <Text style={styles.fieldLabel}>Fecha</Text>
              <DateChoices onChoose={setOccurredOn} presets={[["Hoy", 0], ["Ayer", -1], ["Hace 7 días", -7]]} />
              <TextInput
                style={styles.input}
                accessibilityLabel="Fecha del movimiento"
                placeholder="AAAA-MM-DD"
                value={occurredOn}
                onChangeText={setOccurredOn}
              />
              <Text style={styles.fieldLabel}>Categoría</Text>
              <View style={styles.budgetCategoryChips}>
                {[...availableCategories, customBudgetCategory].map((item) => (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: category === item }}
                    style={[
                      styles.budgetCategoryChip,
                      category === item && styles.budgetCategoryChipActive,
                    ]}
                    onPress={() => setCategory(item)}
                  >
                    <Text
                      style={[
                        styles.budgetCategoryChipText,
                        category === item && styles.budgetCategoryChipTextActive,
                      ]}
                    >
                      {item}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {category === customBudgetCategory && (
                <TextInput
                  style={styles.input}
                  accessibilityLabel="Categoría personalizada"
                  placeholder="Escribe la categoría"
                  value={customCategory}
                  onChangeText={setCustomCategory}
                />
              )}
              <Text style={styles.fieldLabel}>Notas opcionales</Text>
              <TextInput
                style={[styles.input, styles.multilineInput]}
                accessibilityLabel="Notas del movimiento"
                placeholder="Detalles adicionales"
                multiline
                value={notes}
                onChangeText={setNotes}
              />
              {createEntry.error && <PanelError message={messageFrom(createEntry.error)} />}
              <View style={styles.modalActions}>
                <AccessibleButton
                  label="Cancelar"
                  style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText}
                  onPress={() => setEntryOpen(false)}
                />
                <AccessibleButton
                  label="Guardar movimiento"
                  busy={createEntry.isPending}
                  disabled={!validEntry}
                  style={styles.button}
                  textStyle={styles.buttonText}
                  onPress={() => createEntry.mutate()}
                />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

type StoredFile = {
  id: string;
  originalFileName: string;
  contentType: string;
  size: number;
  downloadUrl: string;
};
type IssueAttachment = StoredFile & { createdById: string; createdAt: string };
type IssueItem = {
  id: string;
  title: string;
  description?: string;
  location?: string;
  priority: string;
  status: string;
  assignedUserId?: string;
  linkedTaskId?: string;
  attachments: IssueAttachment[];
};
const attachmentTypes = [
  "image/*",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
function formatFileSize(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}
async function uploadIssueAttachment(
  homeId: string,
  issueId: string,
  asset: DocumentPicker.DocumentPickerAsset,
) {
  const form = new FormData();
  if (Platform.OS === "web" && asset.file) form.append("file", asset.file);
  else
    form.append("file", {
      uri: asset.uri,
      name: asset.name,
      type: asset.mimeType ?? "application/octet-stream",
    } as unknown as Blob);
  return request(`/api/homes/${homeId}/issues/${issueId}/attachments`, {
    method: "POST",
    body: form,
  });
}
async function openStoredFile(attachment: StoredFile) {
  const token = await getAccessToken();
  const headers: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};
  if (Platform.OS === "web") {
    const response = await fetch(`${API}${attachment.downloadUrl}`, {
      headers,
    });
    if (!response.ok)
      throw new Error((await response.text()) || `Error ${response.status}`);
    const objectUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = attachment.originalFileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return;
  }
  const safeName = attachment.originalFileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const downloaded = await File.downloadFileAsync(
    `${API}${attachment.downloadUrl}`,
    new File(Paths.cache, `${attachment.id}-${safeName}`),
    { headers, idempotent: true },
  );
  if (await downloaded.canPreview({ mimeType: attachment.contentType })) {
    await downloaded.preview({
      title: attachment.originalFileName,
      mimeType: attachment.contentType,
    });
    return;
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.uri, {
      dialogTitle: attachment.originalFileName,
      mimeType: attachment.contentType,
    });
    return;
  }
  throw new Error("No hay una aplicación compatible para abrir este archivo.");
}
function IssuesPanel({
  homeId,
  members,
  onClose,
}: {
  homeId: string;
  members: Member[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState<"Normal" | "High" | "Urgent">("Normal");
  const [attachmentIssue, setAttachmentIssue] = useState<IssueItem>();
  const [pickedAttachment, setPickedAttachment] =
    useState<DocumentPicker.DocumentPickerAsset>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [assignee, setAssignee] = useState<string>();
  const issues = useQuery<IssueItem[]>({
    queryKey: ["issues", homeId],
    queryFn: () => request(`/api/homes/${homeId}/issues`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["issues", homeId] });
  const create = useMutation({
    mutationFn: () =>
      request(`/api/homes/${homeId}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title,
          description,
          location,
          priority,
          assignedUserId: assignee,
        }),
      }),
    onSuccess: () => {
      setTitle("");
      setDescription("");
      setLocation("");
      setAssignee(undefined);
      setPriority("Normal");
      setFilter("open");
      setSearch("");
      setCreateOpen(false);
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      queueableRequest(homeId, `/api/homes/${homeId}/issues/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    onSuccess: refresh,
  });
  const createTask = useMutation({
    mutationFn: (id: string) =>
      request(`/api/homes/${homeId}/issues/${id}/create-task`, {
        method: "POST",
      }),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ["tasks", homeId] });
    },
    onError: (error) =>
      Alert.alert("No se pudo crear la tarea", messageFrom(error)),
  });
  const upload = useMutation({
    mutationFn: ({
      issueId,
      asset,
    }: {
      issueId: string;
      asset: DocumentPicker.DocumentPickerAsset;
    }) => uploadIssueAttachment(homeId, issueId, asset),
    onSuccess: () => {
      setAttachmentIssue(undefined);
      setPickedAttachment(undefined);
      refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudo subir el archivo", messageFrom(error)),
  });
  const removeAttachment = useMutation({
    mutationFn: ({
      issueId,
      attachmentId,
    }: {
      issueId: string;
      attachmentId: string;
    }) =>
      request(
        `/api/homes/${homeId}/issues/${issueId}/attachments/${attachmentId}`,
        { method: "DELETE" },
      ),
    onSuccess: refresh,
    onError: (error) => Alert.alert("No se pudo eliminar", messageFrom(error)),
  });
  const pickAttachment = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: attachmentTypes,
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > 10 * 1024 * 1024) {
        Alert.alert(
          "Archivo demasiado grande",
          "El tamaño máximo permitido es 10 MB.",
        );
        return;
      }
      setPickedAttachment(asset);
    } catch (error) {
      Alert.alert("No se pudo seleccionar", messageFrom(error));
    }
  };
  const closeAttachmentModal = () => {
    if (upload.isPending) return;
    setAttachmentIssue(undefined);
    setPickedAttachment(undefined);
  };
  const confirmDelete = (issueId: string, attachment: IssueAttachment) =>
    Alert.alert(
      "Eliminar archivo",
      `¿Quieres eliminar ${attachment.originalFileName}?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () =>
            removeAttachment.mutate({ issueId, attachmentId: attachment.id }),
        },
      ],
    );
  const openAttachment = (attachment: IssueAttachment) =>
    openStoredFile(attachment).catch((error) =>
      Alert.alert("No se pudo abrir", messageFrom(error)),
    );
  const allIssues = issues.data ?? [];
  const openCount = allIssues.filter((issue) => issue.status !== "Resolved").length;
  const priorityOrder: Record<string, number> = { Urgent: 0, High: 1, Normal: 2, Low: 3 };
  const visibleIssues = allIssues.filter((issue) => {
    const matchesStatus = filter === "all" || (filter === "resolved") === (issue.status === "Resolved");
    const assigneeName = members.find((member) => member.userId === issue.assignedUserId)?.name;
    return matchesStatus && [issue.title, issue.description, issue.location, assigneeName]
      .some((value) => value?.toLocaleLowerCase("es-ES").includes(search.trim().toLocaleLowerCase("es-ES")));
  }).sort((a, b) => Number(a.status === "Resolved") - Number(b.status === "Resolved") ||
    (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2));
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.secondaryHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={styles.backButton}
          onPress={onClose}
        >
          <Text style={styles.backButtonText}>‹ Volver</Text>
        </Pressable>
        <View>
          <Text style={styles.eyebrow}>MANTENIMIENTO</Text>
          <Text style={styles.brand} accessibilityRole="header">Incidencias</Text>
        </View>
      </View>
      <Pressable
        style={styles.createButton}
        onPress={() => setCreateOpen(true)}
      >
        <Text style={styles.createButtonPlus}>＋</Text>
        <Text style={styles.createButtonText}>Registrar incidencia</Text>
      </Pressable>
      {issues.isLoading ? (
        <ActivityIndicator />
      ) : issues.isError ? (
        <PanelError message="No se pudieron cargar las incidencias." onRetry={() => void issues.refetch()} />
      ) : (
        <ScrollView contentContainerStyle={styles.panelContent}>
          <View style={styles.panelToolbar}>
            <PanelFilters label="Estado de incidencia" value={filter} onChange={setFilter} options={[
              ["open", `Abiertas · ${openCount}`],
              ["resolved", `Resueltas · ${allIssues.length - openCount}`], ["all", "Todas"],
            ]} />
            <TextInput accessibilityLabel="Buscar incidencias" placeholder="Buscar por incidencia, lugar o responsable" style={styles.input} value={search} onChangeText={setSearch} />
          </View>
          {update.error && <PanelError message={`No se pudo actualizar la incidencia. ${messageFrom(update.error)}`} />}
          {visibleIssues.length ? (
            visibleIssues.map((issue) => {
              const member = members.find(
                (x) => x.userId === issue.assignedUserId,
              );
              return (
                <View key={issue.id} style={styles.card}>
                  <View style={styles.inventoryHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>{issue.title}</Text>
                      <Text style={styles.panelMeta}>
                        {issue.location ?? "Sin ubicación"} ·{" "}
                        {member?.name ?? "Sin responsable"}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.issueBadge,
                        issue.status === "Resolved" && styles.resolvedBadge,
                      ]}
                    >
                      <Text style={styles.issueBadgeText}>
                        {issueStatusLabels[issue.status] ?? issue.status}
                      </Text>
                    </View>
                  </View>
                  {issue.priority !== "Normal" && (
                    <Text style={styles.panelPriority}>Prioridad {priorityLabels[issue.priority]?.toLocaleLowerCase("es-ES") ?? issue.priority}</Text>
                  )}
                  {issue.description && (
                    <Text style={styles.issueDescription}>
                      {issue.description}
                    </Text>
                  )}
                  <View style={styles.attachmentsHeader}>
                    <Text style={styles.attachmentTitle}>
                      Archivos ({issue.attachments?.length ?? 0})
                    </Text>
                    <Pressable
                      style={styles.addAttachmentButton}
                      onPress={() => setAttachmentIssue(issue)}
                    >
                      <Text style={styles.addAttachmentText}>＋ Añadir</Text>
                    </Pressable>
                  </View>
                  {issue.attachments?.map((attachment) => (
                    <View key={attachment.id} style={styles.attachmentRow}>
                      <Pressable
                        style={styles.attachmentInfo}
                        onPress={() => openAttachment(attachment)}
                      >
                        <Text style={styles.attachmentName} numberOfLines={1}>
                          {attachment.originalFileName}
                        </Text>
                        <Text style={styles.attachmentMeta}>
                          {formatFileSize(attachment.size)} · Abrir
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`Eliminar ${attachment.originalFileName}`}
                        style={styles.deleteAttachmentButton}
                        onPress={() => confirmDelete(issue.id, attachment)}
                      >
                        <Text style={styles.deleteAttachmentText}>×</Text>
                      </Pressable>
                    </View>
                  ))}
                  <View style={styles.statusRow}>
                    {issue.status !== "Repairing" &&
                      issue.status !== "Resolved" && (
                        <Pressable
                          accessibilityRole="button"
                          disabled={update.isPending}
                          style={styles.statusChip}
                          onPress={() =>
                            update.mutate({ id: issue.id, status: "Repairing" })
                          }
                        >
                          <Text style={styles.statusText}>En reparación</Text>
                        </Pressable>
                      )}
                    {issue.status !== "Resolved" && (
                      <Pressable
                        accessibilityRole="button"
                        disabled={update.isPending}
                        style={styles.statusChip}
                        onPress={() =>
                          update.mutate({ id: issue.id, status: "Resolved" })
                        }
                      >
                        <Text style={styles.statusText}>Resolver</Text>
                      </Pressable>
                    )}
                    {issue.status === "Resolved" && (
                      <Pressable accessibilityRole="button" disabled={update.isPending} style={styles.statusChip}
                        onPress={() => update.mutate({ id: issue.id, status: "Pending" })}>
                        <Text style={styles.statusText}>Reabrir</Text>
                      </Pressable>
                    )}
                    {issue.status !== "Resolved" && !issue.linkedTaskId && (
                      <Pressable
                        style={styles.statusChip}
                        onPress={() => createTask.mutate(issue.id)}
                      >
                        <Text style={styles.statusText}>Crear tarea</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })
          ) : (
            <View style={styles.empty}>
              <Text style={styles.cardTitle}>{search.trim() ? "No hay coincidencias" : filter === "resolved" ? "No hay incidencias resueltas" : "No hay incidencias en esta vista"}</Text>
            </View>
          )}
        </ScrollView>
      )}
      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, styles.budgetModalCard]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Nueva incidencia</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar modal"
                style={styles.closeButton}
                onPress={() => setCreateOpen(false)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.panelEditor} keyboardShouldPersistTaps="handled">
            <QuickChoices
              label="Incidencias habituales"
              options={[...(issues.data ?? []).map((issue) => issue.title), ...commonIssues]}
              onChoose={setTitle}
            />
            <Text style={styles.fieldLabel}>Qué ocurre</Text>
            <TextInput
              style={styles.input}
              placeholder="Ej. El grifo pierde agua"
              value={title}
              onChangeText={setTitle}
            />
            <Text style={styles.fieldLabel}>Descripción</Text>
            <TextInput
              style={styles.input}
              placeholder="Añade detalles"
              value={description}
              onChangeText={setDescription}
            />
            <Text style={styles.fieldLabel}>Ubicación</Text>
            <QuickChoices
              label="Elegir ubicación"
              options={[...(issues.data ?? []).map((issue) => issue.location ?? ""), ...homeLocations]}
              value={location}
              onChoose={setLocation}
            />
            <TextInput
              style={styles.input}
              placeholder="Ej. Cocina"
              value={location}
              onChangeText={setLocation}
            />
            <Text style={styles.fieldLabel}>Responsable</Text>
            <ScrollView horizontal keyboardShouldPersistTaps="handled">
              <Pressable accessibilityRole="button" aria-selected={!assignee}
                style={[styles.memberChip, !assignee && styles.memberChipActive]}
                onPress={() => setAssignee(undefined)}><Text>Sin asignar</Text></Pressable>
              {members.map((member) => (
                <Pressable
                  key={member.userId}
                  style={[
                    styles.memberChip,
                    assignee === member.userId && styles.memberChipActive,
                  ]}
                  onPress={() => setAssignee(member.userId)}
                >
                  <Text>{member.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={styles.fieldLabel}>Prioridad</Text>
            <PanelFilters label="Prioridad de la incidencia" value={priority} onChange={setPriority}
              options={[["Normal", "Normal"], ["High", "Alta"], ["Urgent", "Urgente"]]} />
            {create.error && <PanelError message={messageFrom(create.error)} />}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => setCreateOpen(false)}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                style={[styles.button, !title.trim() && styles.disabledButton]}
                disabled={!title.trim()}
                onPress={() => create.mutate()}
              >
                <Text style={styles.buttonText}>Registrar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!attachmentIssue}
        transparent
        animationType="fade"
        onRequestClose={closeAttachmentModal}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.eyebrow}>INCIDENCIA</Text>
                <Text style={styles.modalTitle}>Añadir archivo</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar modal"
                style={styles.closeButton}
                onPress={closeAttachmentModal}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>{attachmentIssue?.title}</Text>
            <Text style={styles.attachmentHelp}>
              Imágenes, PDF, texto o documentos de Office. Máximo 10 MB.
            </Text>
            <Pressable style={styles.filePickerButton} onPress={pickAttachment}>
              <Text style={styles.filePickerText}>
                {pickedAttachment ? "Cambiar archivo" : "Seleccionar archivo"}
              </Text>
            </Pressable>
            {pickedAttachment && (
              <View style={styles.selectedFile}>
                <Text style={styles.attachmentName} numberOfLines={2}>
                  {pickedAttachment.name}
                </Text>
                <Text style={styles.attachmentMeta}>
                  {formatFileSize(pickedAttachment.size ?? 0)}
                </Text>
              </View>
            )}
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                disabled={upload.isPending}
                onPress={closeAttachmentModal}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.button,
                  (!pickedAttachment || upload.isPending) &&
                    styles.disabledButton,
                ]}
                disabled={!pickedAttachment || upload.isPending}
                onPress={() =>
                  attachmentIssue &&
                  pickedAttachment &&
                  upload.mutate({
                    issueId: attachmentIssue.id,
                    asset: pickedAttachment,
                  })
                }
              >
                <Text style={styles.buttonText}>
                  {upload.isPending ? "Subiendo…" : "Subir"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
const issueStatusLabels: Record<string, string> = {
  Pending: "Pendiente",
  Repairing: "En reparación",
  Resolved: "Resuelta",
};

type SharedDocument = StoredFile & {
  homeId: string;
  createdById: string;
  createdAt: string;
  title: string;
  description?: string;
  isPrivate: boolean;
  allowedUserIds: string[];
  canManage: boolean;
};
async function uploadSharedDocument(
  homeId: string,
  title: string,
  description: string,
  isPrivate: boolean,
  allowedUserIds: string[],
  asset: DocumentPicker.DocumentPickerAsset,
) {
  const form = new FormData();
  form.append("title", title);
  form.append("description", description);
  form.append("isPrivate", String(isPrivate));
  if (isPrivate)
    allowedUserIds.forEach((id) => form.append("allowedUserIds", id));
  if (Platform.OS === "web" && asset.file) form.append("file", asset.file);
  else
    form.append("file", {
      uri: asset.uri,
      name: asset.name,
      type: asset.mimeType ?? "application/octet-stream",
    } as unknown as Blob);
  return request(`/api/homes/${homeId}/documents`, {
    method: "POST",
    body: form,
  });
}
function PrivacySelector({
  isPrivate,
  allowedUserIds,
  members,
  onPrivate,
  onToggle,
}: {
  isPrivate: boolean;
  allowedUserIds: string[];
  members: Member[];
  onPrivate: (value: boolean) => void;
  onToggle: (id: string) => void;
}) {
  return (
    <>
      <View style={styles.privacyRow}>
        <Pressable
          style={[
            styles.privacyOption,
            !isPrivate && styles.privacyOptionActive,
          ]}
          onPress={() => onPrivate(false)}
        >
          <Text style={styles.privacyOptionText}>Todo el hogar</Text>
        </Pressable>
        <Pressable
          style={[
            styles.privacyOption,
            isPrivate && styles.privacyOptionActive,
          ]}
          onPress={() => onPrivate(true)}
        >
          <Text style={styles.privacyOptionText}>Acceso restringido</Text>
        </Pressable>
      </View>
      {isPrivate && (
        <>
          <Text style={styles.fieldLabel}>Personas con acceso</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {members.map((member) => (
              <Pressable
                key={member.userId}
                style={[
                  styles.memberChip,
                  allowedUserIds.includes(member.userId) &&
                    styles.memberChipActive,
                ]}
                onPress={() => onToggle(member.userId)}
              >
                <Text>{member.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Text style={styles.attachmentMeta}>
            El propietario siempre conserva el acceso.
          </Text>
        </>
      )}
    </>
  );
}
function DocumentsPanel({
  homeId,
  members,
  onClose,
}: {
  homeId: string;
  members: Member[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [accessDocument, setAccessDocument] = useState<SharedDocument>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [pickedFile, setPickedFile] =
    useState<DocumentPicker.DocumentPickerAsset>();
  const [accessPrivate, setAccessPrivate] = useState(false);
  const [accessUserIds, setAccessUserIds] = useState<string[]>([]);
  const documents = useQuery<SharedDocument[]>({
    queryKey: ["documents", homeId],
    queryFn: () => request(`/api/homes/${homeId}/documents`),
  });
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["documents", homeId] });
  const resetCreate = () => {
    setCreateOpen(false);
    setTitle("");
    setDescription("");
    setIsPrivate(false);
    setAllowedUserIds([]);
    setPickedFile(undefined);
  };
  const create = useMutation({
    mutationFn: () =>
      uploadSharedDocument(
        homeId,
        title.trim(),
        description.trim(),
        isPrivate,
        allowedUserIds,
        pickedFile!,
      ),
    onSuccess: () => {
      resetCreate();
      refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudo guardar el documento", messageFrom(error)),
  });
  const updateAccess = useMutation({
    mutationFn: () =>
      queueableRequest(
        homeId,
        `/api/homes/${homeId}/documents/${accessDocument!.id}/access`,
        {
          method: "PUT",
          body: JSON.stringify({
            isPrivate: accessPrivate,
            allowedUserIds: accessUserIds,
          }),
        },
      ),
    onSuccess: () => {
      setAccessDocument(undefined);
      refresh();
    },
    onError: (error) =>
      Alert.alert("No se pudieron actualizar los permisos", messageFrom(error)),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      request(`/api/homes/${homeId}/documents/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
    onError: (error) => Alert.alert("No se pudo eliminar", messageFrom(error)),
  });
  const toggle = (
    ids: string[],
    setIds: (value: string[]) => void,
    id: string,
  ) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const pick = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: attachmentTypes,
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.size ?? 0) > 20 * 1024 * 1024) {
        Alert.alert(
          "Documento demasiado grande",
          "El tamaño máximo permitido es 20 MB.",
        );
        return;
      }
      setPickedFile(asset);
      if (!title.trim()) setTitle(asset.name.replace(/\.[^.]+$/, ""));
    } catch (error) {
      Alert.alert("No se pudo seleccionar", messageFrom(error));
    }
  };
  const openAccess = (document: SharedDocument) => {
    setAccessDocument(document);
    setAccessPrivate(document.isPrivate);
    setAccessUserIds(document.allowedUserIds);
  };
  const confirmDelete = (document: SharedDocument) =>
    Alert.alert("Eliminar documento", `¿Quieres eliminar ${document.title}?`, [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Eliminar",
        style: "destructive",
        onPress: () => remove.mutate(document.id),
      },
    ]);
  const openDocument = (document: SharedDocument) =>
    openStoredFile(document).catch((error) =>
      Alert.alert("No se pudo abrir", messageFrom(error)),
    );
  return (
    <View style={{ flex: 1 }}>
      <View style={styles.secondaryHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          style={styles.backButton}
          onPress={onClose}
        >
          <Text style={styles.backButtonText}>‹ Volver</Text>
        </Pressable>
        <View>
          <Text style={styles.eyebrow}>ARCHIVO DEL HOGAR</Text>
          <Text style={styles.modalTitle}>Documentos</Text>
        </View>
      </View>
      <Pressable
        style={styles.createButton}
        onPress={() => setCreateOpen(true)}
      >
        <Text style={styles.createButtonPlus}>＋</Text>
        <Text style={styles.createButtonText}>Añadir documento</Text>
      </Pressable>
      {documents.isLoading ? (
        <ActivityIndicator />
      ) : (
        <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 40 }}>
          {documents.data?.length ? (
            documents.data.map((document) => (
              <View key={document.id} style={styles.card}>
                <View style={styles.inventoryHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{document.title}</Text>
                    <Text style={styles.muted}>
                      {new Date(document.createdAt).toLocaleDateString("es-ES")}{" "}
                      · {formatFileSize(document.size)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.issueBadge,
                      !document.isPrivate && styles.resolvedBadge,
                    ]}
                  >
                    <Text style={styles.issueBadgeText}>
                      {document.isPrivate ? "Privado" : "Hogar"}
                    </Text>
                  </View>
                </View>
                {document.description && (
                  <Text style={styles.issueDescription}>
                    {document.description}
                  </Text>
                )}
                <Pressable
                  style={styles.documentFile}
                  onPress={() => openDocument(document)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.attachmentName} numberOfLines={1}>
                      {document.originalFileName}
                    </Text>
                    <Text style={styles.attachmentMeta}>Abrir o descargar</Text>
                  </View>
                  <Text style={styles.documentOpen}>›</Text>
                </Pressable>
                {document.isPrivate && (
                  <Text style={styles.documentAccess}>
                    {document.allowedUserIds.length
                      ? `Compartido con ${document.allowedUserIds
                          .map(
                            (id) =>
                              members.find((member) => member.userId === id)
                                ?.name,
                          )
                          .filter(Boolean)
                          .join(", ")}`
                      : "Solo el propietario"}
                  </Text>
                )}
                {document.canManage && (
                  <View style={styles.documentActions}>
                    <Pressable
                      style={styles.statusChip}
                      onPress={() => openAccess(document)}
                    >
                      <Text style={styles.statusText}>Permisos</Text>
                    </Pressable>
                    <Pressable
                      style={styles.deleteDocumentButton}
                      onPress={() => confirmDelete(document)}
                    >
                      <Text style={styles.deleteDocumentText}>Eliminar</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ))
          ) : (
            <View style={styles.empty}>
              <Text style={styles.cardTitle}>Sin documentos</Text>
              <Text style={styles.muted}>
                Guarda contratos, manuales o facturas para compartirlos de forma
                segura.
              </Text>
            </View>
          )}
        </ScrollView>
      )}
      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={resetCreate}
      >
        <View style={styles.modalBackdrop}>
          <ScrollView contentContainerStyle={styles.modalScroll}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.eyebrow}>NUEVO</Text>
                  <Text style={styles.modalTitle}>Documento compartido</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cerrar modal"
                  style={styles.closeButton}
                  onPress={resetCreate}
                >
                  <Text style={styles.closeButtonText}>×</Text>
                </Pressable>
              </View>
              <Text style={styles.fieldLabel}>Título</Text>
              <QuickChoices label="Títulos de documentos habituales" options={documentTitles} onChoose={setTitle} />
              <TextInput
                style={styles.input}
                placeholder="Ej. Seguro del hogar"
                value={title}
                maxLength={120}
                onChangeText={setTitle}
              />
              <Text style={styles.fieldLabel}>Descripción</Text>
              <TextInput
                style={styles.input}
                placeholder="Información opcional"
                value={description}
                maxLength={1000}
                onChangeText={setDescription}
              />
              <PrivacySelector
                isPrivate={isPrivate}
                allowedUserIds={allowedUserIds}
                members={members}
                onPrivate={setIsPrivate}
                onToggle={(id) => toggle(allowedUserIds, setAllowedUserIds, id)}
              />
              <Text style={styles.fieldLabel}>Archivo</Text>
              <Pressable style={styles.filePickerButton} onPress={pick}>
                <Text style={styles.filePickerText}>
                  {pickedFile ? "Cambiar archivo" : "Seleccionar archivo"}
                </Text>
              </Pressable>
              {pickedFile && (
                <View style={styles.selectedFile}>
                  <Text style={styles.attachmentName} numberOfLines={2}>
                    {pickedFile.name}
                  </Text>
                  <Text style={styles.attachmentMeta}>
                    {formatFileSize(pickedFile.size ?? 0)} · Máximo 20 MB
                  </Text>
                </View>
              )}
              <View style={styles.modalActions}>
                <Pressable
                  style={styles.secondaryButton}
                  disabled={create.isPending}
                  onPress={resetCreate}
                >
                  <Text style={styles.secondaryButtonText}>Cancelar</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.button,
                    (!title.trim() || !pickedFile || create.isPending) &&
                      styles.disabledButton,
                  ]}
                  disabled={!title.trim() || !pickedFile || create.isPending}
                  onPress={() => create.mutate()}
                >
                  <Text style={styles.buttonText}>
                    {create.isPending ? "Guardando…" : "Guardar"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
      <Modal
        visible={!!accessDocument}
        transparent
        animationType="fade"
        onRequestClose={() => setAccessDocument(undefined)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.eyebrow}>ACCESO</Text>
                <Text style={styles.modalTitle}>Permisos</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar modal"
                style={styles.closeButton}
                onPress={() => setAccessDocument(undefined)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>{accessDocument?.title}</Text>
            <PrivacySelector
              isPrivate={accessPrivate}
              allowedUserIds={accessUserIds}
              members={members}
              onPrivate={setAccessPrivate}
              onToggle={(id) => toggle(accessUserIds, setAccessUserIds, id)}
            />
            <View style={styles.modalActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => setAccessDocument(undefined)}
              >
                <Text style={styles.secondaryButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.button,
                  updateAccess.isPending && styles.disabledButton,
                ]}
                disabled={updateAccess.isPending}
                onPress={() => updateAccess.mutate()}
              >
                <Text style={styles.buttonText}>
                  {updateAccess.isPending ? "Guardando…" : "Guardar permisos"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function CreateResourceModal({
  visible,
  kind,
  title,
  date,
  time,
  taskSuggestion,
  assignee,
  taskBoardId,
  reminderMinutes,
  productCategory,
  productDetails,
  productError,
  recentTitles,
  repeatEveryDays,
  onRepeat,
  rotation,
  onRotation,
  members,
  taskBoards,
  isSaving,
  onTitle,
  onDate,
  onTime,
  onTaskSuggestion,
  onAssignee,
  onTaskBoard,
  onReminder,
  onProductCategory,
  onProductDetails,
  onClose,
  onSave,
}: {
  visible: boolean;
  kind: Kind;
  title: string;
  date: string;
  time: string;
  taskSuggestion: string;
  assignee?: string;
  taskBoardId?: string;
  reminderMinutes: string;
  productCategory: string;
  productDetails: typeof initialProductDetails;
  productError?: string;
  recentTitles: string[];
  repeatEveryDays: number;
  onRepeat: (days: number) => void;
  rotation?: string[];
  onRotation: (order?: string[]) => void;
  members: Member[];
  taskBoards: TaskBoardDefinition[];
  isSaving: boolean;
  onTitle: (value: string) => void;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
  onTaskSuggestion: (value: string) => void;
  onAssignee: (value?: string) => void;
  onTaskBoard: (value?: string) => void;
  onReminder: (value: string) => void;
  onProductCategory: (value: string) => void;
  onProductDetails: (value: typeof initialProductDetails) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const needsDate = kind === "tasks" || kind === "events" || kind === "meals";
  const needsTime = kind === "tasks" || kind === "events";
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && toDateKey(new Date(`${date}T12:00:00`)) === date;
  const invalidProduct = kind === "products" && (!productDetails.unit.trim() ||
    !Number.isFinite(inventoryNumber(productDetails.quantity)) || !Number.isFinite(inventoryNumber(productDetails.minimum)));
  const rotating = kind === "tasks" && repeatEveryDays > 0 && rotation !== undefined;
  const invalidRotation = rotating && rotation.filter((id) => members.some((member) => member.userId === id)).length < 2;
  const blocked = !title.trim() || (needsDate && !validDate) || (needsTime && !validTime) || invalidProduct || invalidRotation || isSaving;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalCard, styles.budgetModalCard]}>
          <View style={styles.modalHeader}>
            <View>
              <Text style={styles.eyebrow}>NUEVO</Text>
              <Text style={styles.modalTitle}>{createLabels[kind]}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar modal"
              style={styles.closeButton}
              onPress={onClose}
            >
              <Text style={styles.closeButtonText}>×</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.panelEditor} keyboardShouldPersistTaps="handled">
          {kind === "tasks" ? (
            <TaskCreationFields
              key={visible ? "visible" : "hidden"}
              title={title}
              time={time}
              taskSuggestion={taskSuggestion}
              recentTitles={recentTitles}
              onTitle={onTitle}
              onTime={onTime}
              onTaskSuggestion={onTaskSuggestion}
            />
          ) : (
            <>
              {kind === "products" && (
                <CatalogPicker label="Catálogo de productos"
                  onChoose={(product) => {
                    onTitle(product.name);
                    onProductCategory(product.category);
                  }}
                />
              )}
              {kind === "events" && (
                <QuickChoices label="Eventos habituales y anteriores" options={[...recentTitles, ...commonEvents]} onChoose={onTitle} />
              )}
              {kind === "shopping-lists" && (
                <QuickChoices label="Nombres habituales de listas" options={shoppingListNames} onChoose={onTitle} />
              )}
              <Text style={styles.fieldLabel}>
                {kind === "products"
                  ? "Nombre del producto"
                  : kind === "shopping-lists"
                    ? "Nombre de la lista"
                    : "Título"}
              </Text>
              <TextInput
                style={styles.input}
                accessibilityLabel={kind === "products" ? "Nombre del producto" : kind === "shopping-lists" ? "Nombre de la lista" : "Título"}
                maxLength={kind === "products" ? 120 : undefined}
                placeholder={createPlaceholders[kind]}
                value={title}
                onChangeText={onTitle}
              />
            </>
          )}
          {needsDate && (
            <>
              <Text style={styles.fieldLabel}>Fecha</Text>
              <DateChoices onChoose={onDate} />
              <TextInput
                accessibilityLabel="Fecha prevista"
                style={styles.input}
                placeholder="AAAA-MM-DD"
                value={date}
                onChangeText={onDate}
              />
            </>
          )}
          {kind === "events" && (
            <>
              <Text style={styles.fieldLabel}>Hora</Text>
              <QuickChoices label="Elegir hora del evento" options={commonTimes} value={time} onChoose={onTime} />
              <TextInput accessibilityLabel="Hora del evento" style={styles.input}
                placeholder="HH:MM" maxLength={5} value={time} onChangeText={onTime} />
            </>
          )}
          {kind === "tasks" && (
            <>
              <QuickChoices
                label={`Repetición · ${routineOptions.find((option) => option.days === repeatEveryDays)?.label ?? "No repetir"}`}
                options={routineOptions.map((option) => option.label)}
                value={routineOptions.find((option) => option.days === repeatEveryDays)?.label}
                onChoose={(label) => onRepeat(routineOptions.find((option) => option.label === label)?.days ?? 0)}
              />
              {repeatEveryDays > 0 &&
                <RoutineRotationFields members={members} order={rotation} onChange={onRotation} disabled={isSaving} />}
            </>
          )}
          {kind === "products" && (
            <>
              <Text style={styles.fieldLabel}>Cantidad inicial y unidad</Text>
              <QuickChoices label="Elegir unidad" options={commonUnits} value={productDetails.unit}
                onChoose={(unit) => onProductDetails({ ...productDetails, unit })} />
              <View style={styles.panelActionRow}>
                <TextInput accessibilityLabel="Cantidad inicial" style={[styles.input, { flex: 1 }]} keyboardType="decimal-pad" value={productDetails.quantity}
                  onChangeText={(quantity) => onProductDetails({ ...productDetails, quantity })} />
                <TextInput accessibilityLabel="Unidad" style={[styles.input, { flex: 1 }]} maxLength={30} value={productDetails.unit}
                  onChangeText={(unit) => onProductDetails({ ...productDetails, unit })} />
              </View>
              <Text style={styles.fieldLabel}>Stock mínimo</Text>
              <TextInput accessibilityLabel="Stock mínimo" style={styles.input} keyboardType="decimal-pad" value={productDetails.minimum}
                onChangeText={(minimum) => onProductDetails({ ...productDetails, minimum })} />
              <Text style={styles.fieldLabel}>Ubicación (opcional)</Text>
              <QuickChoices label="Elegir ubicación de inventario" options={stockLocations} value={productDetails.location}
                onChoose={(location) => onProductDetails({ ...productDetails, location })} />
              <TextInput accessibilityLabel="Ubicación del producto" style={styles.input} maxLength={120} value={productDetails.location}
                onChangeText={(location) => onProductDetails({ ...productDetails, location })} />
              <Text style={styles.fieldLabel}>Categoría</Text>
              <View style={styles.inventoryCategoryOptions}>
                {productCategories.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: productCategory === item }} style={[styles.inventoryCategoryChip, productCategory === item && styles.inventoryCategoryChipActive]} onPress={() => onProductCategory(item)}><Text style={[styles.inventoryCategoryChipText, productCategory === item && styles.inventoryCategoryChipTextActive]}>{item}</Text></Pressable>)}
              </View>
              {!!productError && <PanelError message={productError} />}
            </>
          )}
          {(kind === "tasks" || kind === "events") && (
            <>
              <Text style={styles.fieldLabel}>Recordatorio</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {[
                  ["none", "Sin aviso"],
                  ["10", "10 min antes"],
                  ["30", "30 min antes"],
                  ["60", "1 h antes"],
                  ["1440", "1 día antes"],
                ].map(([value, label]) => (
                  <Pressable
                    key={value}
                    style={[
                      styles.memberChip,
                      reminderMinutes === value && styles.memberChipActive,
                    ]}
                    onPress={() => onReminder(value)}
                  >
                    <Text>{label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )}
          {kind === "tasks" && (
            <>
              <Text style={styles.fieldLabel}>Tablero</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: !taskBoardId }}
                  style={[
                    styles.memberChip,
                    !taskBoardId && styles.memberChipActive,
                  ]}
                  onPress={() => onTaskBoard(undefined)}
                >
                  <Text>Sin tablero</Text>
                </Pressable>
                {taskBoards.map((board) => (
                  <Pressable
                    key={board.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Crear en tablero ${board.name}`}
                    accessibilityState={{ selected: taskBoardId === board.id }}
                    style={[
                      styles.memberChip,
                      taskBoardId === board.id && styles.memberChipActive,
                    ]}
                    onPress={() => onTaskBoard(board.id)}
                  >
                    <Text>{board.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              {!rotating && <>
              <Text style={styles.fieldLabel}>Responsable</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <Pressable
                  style={[
                    styles.memberChip,
                    !assignee && styles.memberChipActive,
                  ]}
                  onPress={() => onAssignee(undefined)}
                >
                  <Text>Sin asignar</Text>
                </Pressable>
                {members.map((member) => (
                  <Pressable
                    key={member.userId}
                    style={[
                      styles.memberChip,
                      assignee === member.userId && styles.memberChipActive,
                    ]}
                    onPress={() => onAssignee(member.userId)}
                  >
                    <Text>{member.name}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              </>}
            </>
          )}
          </ScrollView>
          <View style={styles.modalActions}>
            <Pressable style={styles.secondaryButton} onPress={onClose}>
              <Text style={styles.secondaryButtonText}>Cancelar</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[styles.button, blocked && styles.disabledButton]}
              disabled={blocked}
              onPress={onSave}
            >
              <Text style={styles.buttonText}>
                {isSaving ? "Guardando…" : "Crear"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
const createLabels: Record<Kind, string> = {
  tasks: "Crear tarea",
  events: "Crear evento",
  meals: "Planificar comida",
  products: "Añadir producto",
  "shopping-lists": "Crear lista",
};
const createPlaceholders: Record<Kind, string> = {
  tasks: "Ej. Limpiar el baño",
  events: "Ej. Cita médica",
  meals: "Ej. Lentejas",
  products: "Ej. Detergente",
  "shopping-lists": "Ej. Compra semanal",
};

function SettingsPanel({
  onClose,
  onDeleted,
}: {
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [nameOverride, setNameOverride] = useState<string>();
  const [emailOverride, setEmailOverride] = useState<string>();
  const [profilePassword, setProfilePassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const requiredConfirmation = "ELIMINAR MI CUENTA";
  const profile = useQuery<{ id: string; name: string; email: string }>({
    queryKey: ["account"],
    queryFn: () => request("/api/account"),
  });
  const name = nameOverride ?? profile.data?.name ?? "";
  const email = emailOverride ?? profile.data?.email ?? "";
  const profileUpdate = useMutation({
    mutationFn: () =>
      request("/api/account", {
        method: "PUT",
        body: JSON.stringify({
          name,
          email,
          currentPassword: profilePassword,
        }),
      }),
    onSuccess: (updatedProfile) => {
      setNameOverride(updatedProfile.name);
      setEmailOverride(updatedProfile.email);
      setProfilePassword("");
      profile.refetch();
      Alert.alert("Perfil actualizado", "Tus datos se han guardado.");
    },
    onError: (error) =>
      Alert.alert("No se pudo actualizar el perfil", messageFrom(error)),
  });
  const passwordUpdate = useMutation({
    mutationFn: () =>
      request("/api/account/password", {
        method: "PUT",
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    onSuccess: async () => {
      await clearAuthSession();
      await sessionStorage.remove("activeHomeId");
      await offlineQueue.clear();
      Alert.alert(
        "Contraseña actualizada",
        "Se han cerrado todas las sesiones. Vuelve a iniciar sesión.",
      );
      onDeleted();
    },
    onError: (error) =>
      Alert.alert("No se pudo cambiar la contraseña", messageFrom(error)),
  });
  const deletion = useMutation({
    mutationFn: () =>
      request("/api/account", {
        method: "DELETE",
        body: JSON.stringify({ password: deletePassword, confirmation }),
      }),
    onSuccess: async () => {
      await clearAuthSession();
      await sessionStorage.remove("activeHomeId");
      await offlineQueue.clear();
      onDeleted();
    },
    onError: (error) =>
      Alert.alert("No se pudo eliminar la cuenta", messageFrom(error)),
  });
  const canUpdateProfile =
    name.trim().length > 0 && email.trim().length > 0 && profilePassword.length > 0;
  const canUpdatePassword =
    currentPassword.length > 0 &&
    newPassword.length >= 10 &&
    newPassword === repeatPassword;
  const canDelete =
    deletePassword.length > 0 && confirmation.trim() === requiredConfirmation;

  return (
    <ScrollView contentContainerStyle={styles.settingsContent}>
      <View style={styles.secondaryHeader}>
        <AccessibleButton
          label="Volver"
          style={styles.backButton}
          textStyle={styles.backButtonText}
          onPress={onClose}
        />
        <View>
          <Text style={styles.eyebrow}>CUENTA</Text>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Privacidad y cuenta
          </Text>
        </View>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Mis datos</Text>
        {profile.isLoading ? (
          <ActivityIndicator />
        ) : (
          <>
            <Text style={styles.fieldLabel}>Nombre</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Nombre del perfil"
              value={name}
              onChangeText={setNameOverride}
            />
            <Text style={styles.fieldLabel}>Correo electrónico</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Correo electrónico del perfil"
              autoCapitalize="none"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmailOverride}
            />
            <Text style={styles.fieldLabel}>Contraseña actual</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Contraseña para guardar el perfil"
              placeholder="Confirma tu contraseña"
              secureTextEntry
              value={profilePassword}
              onChangeText={setProfilePassword}
            />
            <AccessibleButton
              label="Guardar perfil"
              busy={profileUpdate.isPending}
              disabled={!canUpdateProfile}
              style={styles.button}
              textStyle={styles.buttonText}
              onPress={() => profileUpdate.mutate()}
            />
          </>
        )}
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Cambiar contraseña</Text>
        <Text style={styles.muted}>
          Al cambiarla se cerrarán todas las sesiones por seguridad.
        </Text>
        <Text style={styles.fieldLabel}>Contraseña actual</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Contraseña actual para cambiarla"
          secureTextEntry
          value={currentPassword}
          onChangeText={setCurrentPassword}
        />
        <Text style={styles.fieldLabel}>Nueva contraseña</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Nueva contraseña"
          secureTextEntry
          value={newPassword}
          onChangeText={setNewPassword}
        />
        <Text style={styles.fieldLabel}>Repite la nueva contraseña</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Repetir nueva contraseña"
          secureTextEntry
          value={repeatPassword}
          onChangeText={setRepeatPassword}
        />
        <AccessibleButton
          label="Cambiar contraseña"
          busy={passwordUpdate.isPending}
          disabled={!canUpdatePassword}
          style={styles.button}
          textStyle={styles.buttonText}
          onPress={() => passwordUpdate.mutate()}
        />
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Eliminar mi cuenta</Text>
        <Text style={styles.dangerHelp}>
          La eliminación es permanente. Se borrarán tu perfil, sesiones,
          recordatorios y dispositivos. Los hogares donde seas la única persona
          y sus archivos se eliminarán. En hogares compartidos se conservará la
          información común y otra persona pasará a ser administradora.
        </Text>
        <Text style={styles.fieldLabel}>Contraseña actual</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Contraseña actual para eliminar la cuenta"
          placeholder="Contraseña"
          secureTextEntry
          value={deletePassword}
          onChangeText={setDeletePassword}
        />
        <Text style={styles.fieldLabel}>
          Escribe {requiredConfirmation}
        </Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Confirmación para eliminar la cuenta"
          placeholder={requiredConfirmation}
          autoCapitalize="characters"
          value={confirmation}
          onChangeText={setConfirmation}
        />
        <AccessibleButton
          label="Eliminar mi cuenta definitivamente"
          busy={deletion.isPending}
          disabled={!canDelete}
          style={styles.dangerButton}
          textStyle={styles.dangerButtonText}
          onPress={() =>
            Alert.alert(
              "Eliminar cuenta definitivamente",
              "Esta acción no se puede deshacer.",
              [
                { text: "Cancelar", style: "cancel" },
                {
                  text: "Eliminar",
                  style: "destructive",
                  onPress: () => deletion.mutate(),
                },
              ],
            )
          }
        />
      </View>
    </ScrollView>
  );
}

function MembersPanel({
  home,
  members,
  onClose,
}: {
  home: Home;
  members: Member[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const currentMember = members.find((member) => member.isCurrentUser);
  const canManage = currentMember?.role === "Admin";
  const adminCount = members.filter((member) => member.role === "Admin").length;
  const [inviteEmail, setInviteEmail] = useState("");
  const [createdInvitation, setCreatedInvitation] =
    useState<HomeInvitation>();
  const [copyStatus, setCopyStatus] = useState("");
  const invitationUrl = createdInvitation && (Platform.OS === "web"
    ? buildWebInvitationLink(globalThis.location.origin, createdInvitation.token)
    : createdInvitation.inviteUrl);
  const copyInvitation = async (url: string) => {
    try {
      await globalThis.navigator.clipboard.writeText(url);
      setCopyStatus("Enlace copiado.");
    } catch {
      setCopyStatus("Selecciona el enlace y cópialo con el teclado.");
    }
  };
  const invitation = useMutation({
    mutationFn: () =>
      request(`/api/homes/${home.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail }),
      }),
    onSuccess: (result: HomeInvitation) => {
      setCreatedInvitation(result);
      setInviteEmail("");
      setCopyStatus("");
    },
  });
  const roleUpdate = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: string }) =>
      request(`/api/homes/${home.id}/members/${memberId}/role`, {
        method: "PUT",
        body: JSON.stringify({ role }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["members", home.id] });
      qc.invalidateQueries({ queryKey: ["homes"] });
    },
    onError: (error) =>
      Alert.alert("No se pudo cambiar el rol", messageFrom(error)),
  });
  const removal = useMutation({
    mutationFn: (memberId: string) =>
      request(`/api/homes/${home.id}/members/${memberId}`, {
        method: "DELETE",
      }),
    onSuccess: (_, memberId) => {
      qc.invalidateQueries({ queryKey: ["members", home.id] });
      qc.invalidateQueries({ queryKey: ["homes"] });
      if (memberId === currentMember?.userId) onClose();
    },
    onError: (error) =>
      Alert.alert("No se pudo retirar al miembro", messageFrom(error)),
  });

  return (
    <ScrollView contentContainerStyle={styles.settingsContent}>
      <View style={styles.secondaryHeader}>
        <AccessibleButton
          label="Volver"
          style={styles.backButton}
          textStyle={styles.backButtonText}
          onPress={onClose}
        />
        <View>
          <Text style={styles.eyebrow}>HOGAR</Text>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Miembros y roles
          </Text>
        </View>
      </View>
      {!canManage && (
        <View style={styles.noticeCard}>
          <Text style={styles.muted}>
            Solo las personas administradoras pueden cambiar roles o retirar
            miembros.
          </Text>
        </View>
      )}
      {canManage && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Invitar a una persona</Text>
          <Text style={styles.muted}>
            Envía el enlace a la persona invitada. Caduca en siete días y solo
            funciona con el correo indicado.
          </Text>
          <TextInput
            style={styles.input}
            accessibilityLabel="Correo de la persona invitada"
            placeholder="persona@ejemplo.com"
            keyboardType="email-address"
            autoCapitalize="none"
            value={inviteEmail}
            onChangeText={setInviteEmail}
          />
          <AccessibleButton
            label="Crear invitación"
            busy={invitation.isPending}
            disabled={!inviteEmail.trim()}
            style={styles.button}
            textStyle={styles.buttonText}
            onPress={() => {
              setCreatedInvitation(undefined);
              invitation.mutate();
            }}
          />
          {invitation.error && <PanelError message={invitationErrorMessage(invitation.error)} />}
          {invitationUrl && createdInvitation && (
            <View style={styles.invitationResult}>
              <Text style={styles.fieldLabel}>Enlace de invitación</Text>
              <Text
                selectable
                accessibilityLabel="Enlace de invitación creado"
                style={styles.invitationLink}
              >
                {invitationUrl}
              </Text>
              {Platform.OS === "web" ? (
                <>
                  <AccessibleButton
                    label="Copiar enlace"
                    style={styles.secondaryButton}
                    textStyle={styles.secondaryButtonText}
                    onPress={() => void copyInvitation(invitationUrl)}
                  />
                  {copyStatus && <Text style={styles.muted} accessibilityLiveRegion="polite">{copyStatus}</Text>}
                  <Text style={styles.muted}>Código para introducir en la app</Text>
                  <Text selectable style={styles.invitationLink}>{createdInvitation.token}</Text>
                </>
              ) : (
                <AccessibleButton
                  label="Compartir invitación"
                  style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText}
                  onPress={() =>
                    void Share.share({
                      title: "Invitación a Home Manager",
                      message: `Te han invitado a un hogar en Home Manager: ${invitationUrl}`,
                    }).catch(() =>
                      Alert.alert(
                        "No se pudo compartir",
                        "Mantén pulsado el enlace para copiarlo.",
                      ),
                    )
                  }
                />
              )}
            </View>
          )}
        </View>
      )}
      {members.map((member) => {
        const protectsLastAdmin = member.role === "Admin" && adminCount === 1;
        return (
          <View key={member.userId} style={styles.card}>
            <View style={styles.memberHeader}>
              <View style={styles.memberIdentity}>
                <Text style={styles.cardTitle}>
                  {member.name}{member.isCurrentUser ? " (tú)" : ""}
                </Text>
                <Text style={styles.muted}>{member.email}</Text>
              </View>
              <View style={styles.roleBadge}>
                <Text style={styles.roleBadgeText}>
                  {member.role === "Admin" ? "Admin" : "Miembro"}
                </Text>
              </View>
            </View>
            {canManage && (
              <View style={styles.memberActions}>
                <AccessibleButton
                  label={
                    member.role === "Admin"
                      ? `Hacer miembro a ${member.name}`
                      : `Hacer administrador a ${member.name}`
                  }
                  busy={roleUpdate.isPending}
                  disabled={protectsLastAdmin}
                  style={styles.secondaryButton}
                  textStyle={styles.secondaryButtonText}
                  onPress={() =>
                    roleUpdate.mutate({
                      memberId: member.userId,
                      role: member.role === "Admin" ? "Member" : "Admin",
                    })
                  }
                />
                <AccessibleButton
                  label={
                    member.isCurrentUser
                      ? "Salir de este hogar"
                      : `Expulsar a ${member.name}`
                  }
                  busy={removal.isPending}
                  disabled={protectsLastAdmin}
                  style={styles.memberRemoveButton}
                  textStyle={styles.memberRemoveText}
                  onPress={() =>
                    Alert.alert(
                      member.isCurrentUser
                        ? "Salir del hogar"
                        : "Retirar miembro",
                      member.isCurrentUser
                        ? "Dejarás de acceder a los datos compartidos de este hogar."
                        : `${member.name} dejará de acceder a este hogar.`,
                      [
                        { text: "Cancelar", style: "cancel" },
                        {
                          text: member.isCurrentUser ? "Salir" : "Retirar",
                          style: "destructive",
                          onPress: () => removal.mutate(member.userId),
                        },
                      ],
                    )
                  }
                />
              </View>
            )}
            {protectsLastAdmin && canManage && (
              <Text style={styles.muted}>
                Promociona primero a otra persona administradora.
              </Text>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

function invitationErrorMessage(error: unknown, accepting = false) {
  const message = messageFrom(error);
  if (accepting && message === "Error 403") return "La invitación pertenece a otro correo. Entra con la cuenta invitada.";
  if (accepting && message === "Error 404") return "La invitación ha caducado, ya se usó o el código no es válido.";
  const fallback = accepting ? "No se pudo aceptar la invitación." : "No se pudo crear la invitación.";
  try {
    return (JSON.parse(message) as { message?: string } | null)?.message ?? fallback;
  } catch {
    return fallback;
  }
}

function JoinInvitationModal({
  visible,
  token,
  isJoining,
  error,
  onToken,
  onClose,
  onJoin,
}: {
  visible: boolean;
  token: string;
  isJoining: boolean;
  error?: string;
  onToken: (value: string) => void;
  onClose: () => void;
  onJoin: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} accessibilityRole="header">
              Unirse a un hogar
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar invitación"
              style={styles.closeButton}
              onPress={onClose}
            >
              <Text style={styles.closeButtonText}>×</Text>
            </Pressable>
          </View>
          <Text style={styles.muted}>
            Pega el enlace o el código y acepta con la cuenta del correo invitado.
          </Text>
          <TextInput
            style={styles.input}
            accessibilityLabel="Token de invitación"
            placeholder="Enlace o código"
            autoCapitalize="none"
            autoCorrect={false}
            value={token}
            onChangeText={onToken}
          />
          {error && <PanelError message={error} />}
          <AccessibleButton
            label="Aceptar invitación"
            busy={isJoining}
            disabled={!token.trim()}
            style={styles.button}
            textStyle={styles.buttonText}
            onPress={onJoin}
          />
        </View>
      </View>
    </Modal>
  );
}

function HomeApp({ onLogout }: { onLogout: () => void }) {
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const wideLayout = width >= 720;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const offlineCount = useOfflineQueue(qc);
  const homes = useQuery<Home[]>({
    queryKey: ["homes"],
    queryFn: () => request("/api/homes"),
  });
  const [activeHomeId, setActiveHomeId] = useState<string>();
  const [homeSelectionReady, setHomeSelectionReady] = useState(false);
  useEffect(() => {
    let active = true;
    void sessionStorage.get("activeHomeId").then((storedHomeId) => {
      if (!active) return;
      setActiveHomeId(storedHomeId ?? undefined);
      setHomeSelectionReady(true);
    });
    return () => {
      active = false;
    };
  }, []);
  const home = homeSelectionReady
    ? (homes.data?.find((candidate) => candidate.id === activeHomeId) ??
      homes.data?.[0])
    : undefined;
  const realtimeStatus = useHomeRealtime(home?.id, qc);
  const [homeName, setHomeName] = useState("");
  const [tab, setTab] = useState<HomeTab>("today");
  const [focusedShoppingList, setFocusedShoppingList] = useState<string>();
  const resourceKind = tab === "today" ? "tasks" : tab;
  const [repeatEveryDays, setRepeatEveryDays] = useState(0);
  const [routineRotation, setRoutineRotation] = useState<string[]>();
  const [todayClock, setTodayClock] = useState(() => new Date());
  const [queuedTodayTasks, setQueuedTodayTasks] = useState<string[]>([]);
  const [todayNotice, setTodayNotice] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setTodayClock(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const [title, setTitle] = useState("");
  const [taskSuggestion, setTaskSuggestion] = useState("");
  const [scheduledTime, setScheduledTime] = useState("18:00");
  const [productCategory, setProductCategory] = useState<string>(productCategories[0]);
  const [productDetails, setProductDetails] = useState(initialProductDetails);
  const [assignee, setAssignee] = useState<string>();
  const [taskBoardId, setTaskBoardId] = useState<string>();
  const [reminderMinutes, setReminderMinutes] = useState("none");
  const [createOpen, setCreateOpen] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [showDocuments, setShowDocuments] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [showReminders, setShowReminders] = useState(false);
  const [showBudget, setShowBudget] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMembers, setShowMembers] = useState(false);
  const [homeCreateOpen, setHomeCreateOpen] = useState(false);
  const [joinInvitationOpen, setJoinInvitationOpen] = useState(false);
  const [invitationToken, setInvitationToken] = useState("");
  const [scheduledDate, setScheduledDate] = useState(toDateKey(new Date()));
  useEffect(() => {
    let active = true;
    const openInvitation = (url: string | null) => {
      if (!active || !url) return;
      const token = getInvitationToken(url);
      if (token) {
        setInvitationToken(token);
        setJoinInvitationOpen(true);
      }
    };
    if (Platform.OS === "web") {
      const readBrowserLink = () => openInvitation(globalThis.location.href);
      readBrowserLink();
      globalThis.addEventListener("hashchange", readBrowserLink);
      return () => globalThis.removeEventListener("hashchange", readBrowserLink);
    }
    void Linking.getInitialURL().then(openInvitation);
    const subscription = Linking.addEventListener("url", ({ url }) =>
      openInvitation(url),
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  const createHome = useMutation({
    mutationFn: () =>
      request("/api/homes", {
        method: "POST",
        body: JSON.stringify({ name: homeName, timeZone: "Europe/Madrid" }),
      }),
    onSuccess: (createdHome: Home) => {
      setHomeName("");
      setActiveHomeId(createdHome.id);
      void sessionStorage.set("activeHomeId", createdHome.id);
      setHomeCreateOpen(false);
      qc.invalidateQueries({ queryKey: ["homes"] });
    },
  });
  const acceptInvitation = useMutation({
    mutationFn: () => {
      const value = invitationToken.trim();
      const token = getInvitationToken(value) ?? value;
      return request(
        `/api/invitations/${encodeURIComponent(token)}/accept`,
        { method: "POST" },
      );
    },
    onSuccess: async (result: { homeId: string }) => {
      setActiveHomeId(result.homeId);
      await sessionStorage.set("activeHomeId", result.homeId);
      setInvitationToken("");
      setJoinInvitationOpen(false);
      if (Platform.OS === "web" && getInvitationToken(globalThis.location.href)) {
        const { pathname, search } = globalThis.location;
        globalThis.history.replaceState(globalThis.history.state, "", pathname + search);
      }
      await qc.invalidateQueries({ queryKey: ["homes"] });
    },
  });
  const selectHome = (homeId: string) => {
    setActiveHomeId(homeId);
    void sessionStorage.set("activeHomeId", homeId);
    setCreateOpen(false);
    setShowIssues(false);
    setShowDocuments(false);
    setShowAlerts(false);
    setShowReminders(false);
    setShowBudget(false);
    setShowMembers(false);
    setAssignee(undefined);
    setRepeatEveryDays(0);
    setRoutineRotation(undefined);
    setTaskBoardId(undefined);
    setTodayNotice("");
    setTab("today");
    setFocusedShoppingList(undefined);
  };
  const items = useQuery<any[]>({
    queryKey: [resourceKind, home?.id],
    enabled: !!home,
    queryFn: () => request(`/api/homes/${home!.id}/${resourceKind}`),
  });
  const todayEvents = useQuery<CalendarItem[]>({
    queryKey: ["events", home?.id],
    enabled: !!home && tab === "today",
    queryFn: () => request(`/api/homes/${home!.id}/events`),
  });
  const todayMeals = useQuery<MealItem[]>({
    queryKey: ["meals", home?.id],
    enabled: !!home && tab === "today",
    queryFn: () => request(`/api/homes/${home!.id}/meals`),
  });
  const todayAction = useMutation({
    mutationFn: async ({ homeId, taskId, changes, supportsSchedule }: TodayAction & { homeId: string; supportsSchedule: boolean }) => {
      if (changes.postponeTo && !supportsSchedule) {
        throw new Error("Aplazar a mañana requiere actualizar el servidor de Home Manager.");
      }
      const path = `/api/homes/${homeId}/tasks/${taskId}`;
      const options = {
        method: "PATCH",
        body: JSON.stringify(changes),
      };
      const result = changes.rotationUserIds
        ? await request(path, options)
        : await queueableRequest(homeId, path, options);
      if (changes.status) {
        const reminders = qc.getQueryData<ReminderItem[]>(["reminders", homeId]) ?? [];
        await Promise.allSettled(reminders
          .filter((reminder) => reminder.targetType === "Task" && reminder.targetId === taskId && !reminder.sentAt)
          .map((reminder) => cancelLocalReminder(reminder.id)));
      }
      return result;
    },
    onSuccess: (result, action) => {
      if (result?.queued) {
        if (action.changes.status) setQueuedTodayTasks((ids) => [...ids, action.taskId]);
        setTodayNotice("Cambio guardado. Se sincronizará cuando vuelva la conexión.");
      } else {
        setTodayNotice(action.changes.stopRecurrence ? "La tarea ya no se repetirá."
          : action.changes.rotationUserIds ? "Turnos actualizados."
          : action.changes.status === "Completed" ? "Tarea completada." : "Tarea aplazada a mañana.");
      }
      for (const resource of ["tasks", "agenda-tasks", "task-boards", "reminders"]) {
        void qc.invalidateQueries({ queryKey: [resource, action.homeId] });
      }
    },
    onError: (error) => setTodayNotice(messageFrom(error)),
  });
  const members = useQuery<Member[]>({
    queryKey: ["members", home?.id],
    enabled: !!home,
    queryFn: () => request(`/api/homes/${home!.id}/members`),
  });
  const agendaTasks = useQuery<TaskItem[]>({
    queryKey: ["agenda-tasks", home?.id],
    enabled: !!home && tab === "events",
    queryFn: () => request(`/api/homes/${home!.id}/tasks`),
  });
  const recipes = useQuery<RecipeItem[]>({
    queryKey: ["recipes", home?.id],
    enabled: !!home && tab === "meals",
    queryFn: () => request(`/api/homes/${home!.id}/recipes`),
  });
  const taskBoards = useQuery<TaskBoardDefinition[]>({
    queryKey: ["task-boards", home?.id],
    enabled: !!home,
    queryFn: () => request(`/api/homes/${home!.id}/task-boards`),
  });
  const alertSummary = useQuery<HomeAlerts>({
    queryKey: ["alerts", home?.id],
    enabled: !!home,
    queryFn: () => request(`/api/homes/${home!.id}/alerts`),
  });
  const reminderSummary = useQuery<ReminderItem[]>({
    queryKey: ["reminders", home?.id],
    enabled: !!home,
    queryFn: () => request(`/api/homes/${home!.id}/reminders`),
  });
  const add = useMutation({
    mutationFn: async () => {
      if (resourceKind === "tasks" && repeatEveryDays && !home?.timeZone) {
        throw new Error("Las rutinas recurrentes requieren actualizar el servidor de Home Manager.");
      }
      const scheduled = new Date(
        `${resourceKind === "tasks" || resourceKind === "events" ? scheduledDate : toDateKey(new Date())}T${resourceKind === "tasks" || resourceKind === "events" ? scheduledTime : "12:00"}:00`,
      );
      const bodies: Record<Kind, object> = {
        tasks: {
          title,
          priority: "Normal",
          dueAt: scheduled.toISOString(),
          assignedUserId: repeatEveryDays && routineRotation?.length ? undefined : assignee,
          boardId: taskBoardId,
          checklist: [],
          ...(repeatEveryDays ? { repeatEveryDays, routineDate: scheduledDate, routineTime: `${scheduledTime}:00`,
            rotationUserIds: routineRotation?.filter((id) => members.data?.some((member) => member.userId === id)) } : {}),
        },
        events: { title, startsAt: scheduled.toISOString() },
        meals: { title, mealType: "Cena", plannedFor: scheduledDate },
        products: {
          name: title.trim(),
          quantity: inventoryNumber(productDetails.quantity),
          unit: productDetails.unit.trim(),
          minimumQuantity: inventoryNumber(productDetails.minimum),
          location: productDetails.location.trim() || null,
          category: productCategory,
        },
        "shopping-lists": { name: title },
      };
      const resource = await request(`/api/homes/${home!.id}/${resourceKind}`, {
        method: "POST",
        body: JSON.stringify(bodies[resourceKind]),
      });
      if ((resourceKind === "tasks" || resourceKind === "events") && reminderMinutes !== "none") {
        const reminderAt = new Date(
          (resource.dueAt ? Date.parse(resource.dueAt) : scheduled.getTime()) - Number(reminderMinutes) * 60000,
        );
        if (reminderAt.getTime() > Date.now()) {
          try {
            const reminder = (await request(
              `/api/homes/${home!.id}/reminders`,
              {
                method: "POST",
                body: JSON.stringify({
                  targetType: resourceKind === "tasks" ? "Task" : "Event",
                  targetId: resource.id,
                  scheduledAt: reminderAt.toISOString(),
                  idempotencyKey: `reminder-${Date.now()}-${Math.random()}`,
                }),
              },
            )) as ReminderItem;
            const mode = await configureNotifications();
            if (mode === "local")
              await scheduleLocalReminder(
                `${resourceKind === "tasks" ? "Tarea" : "Evento"}: ${title}`,
                reminderAt,
                reminder.id,
              );
          } catch (error) {
            Alert.alert("Elemento creado sin aviso", messageFrom(error));
          }
        } else
          Alert.alert(
            "Elemento creado sin aviso",
            "La hora del recordatorio ya ha pasado.",
          );
      }
      return resource;
    },
    onSuccess: (created) => {
      setTitle("");
      setTaskSuggestion("");
      setScheduledTime("18:00");
      setProductCategory(productCategories[0]);
      setProductDetails(initialProductDetails);
      setAssignee(undefined);
      setTaskBoardId(undefined);
      setReminderMinutes("none");
      setRepeatEveryDays(0);
      setRoutineRotation(undefined);
      setCreateOpen(false);
      qc.invalidateQueries({ queryKey: [resourceKind, home?.id] });
      qc.invalidateQueries({ queryKey: ["reminders", home?.id] });
      if (resourceKind === "tasks") {
        qc.invalidateQueries({ queryKey: ["agenda-tasks", home?.id] });
        qc.invalidateQueries({ queryKey: ["task-boards", home?.id] });
      }
      if (tab === "products")
        qc.invalidateQueries({ queryKey: ["alerts", home?.id] });
      if (resourceKind === "shopping-lists") setFocusedShoppingList(created.id);
    },
    onError: (error) => {
      if (tab !== "products") Alert.alert("No se pudo crear", error.message);
    },
  });
  const invitationModal = <JoinInvitationModal
    visible={joinInvitationOpen}
    token={invitationToken}
    isJoining={acceptInvitation.isPending}
    error={acceptInvitation.error ? invitationErrorMessage(acceptInvitation.error, true) : undefined}
    onToken={(value) => {
      if (acceptInvitation.isPending) return;
      setInvitationToken(value);
      if (acceptInvitation.error) acceptInvitation.reset();
    }}
    onClose={() => {
      if (acceptInvitation.isPending) return;
      setJoinInvitationOpen(false);
      acceptInvitation.reset();
    }}
    onJoin={() => acceptInvitation.mutate()}
  />;
  if (homes.isLoading || !homeSelectionReady)
    return <ActivityIndicator style={{ flex: 1 }} />;
  if (showSettings)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <SettingsPanel
          onClose={() => setShowSettings(false)}
          onDeleted={onLogout}
        />
      </SafeAreaView>
    );
  if (showMembers && home)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <MembersPanel
          home={home}
          members={members.data ?? []}
          onClose={() => setShowMembers(false)}
        />
      </SafeAreaView>
    );
  if (!homes.data?.length)
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.brand} accessibilityRole="header">
          Crea tu hogar
        </Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Nombre del hogar"
          placeholder="Ej. Casa del Olivo"
          value={homeName}
          onChangeText={setHomeName}
        />
        <Button label="Crear hogar" onPress={() => createHome.mutate()} />
        <AccessibleButton
          label="Tengo una invitación"
          style={styles.secondaryButton}
          textStyle={styles.secondaryButtonText}
          onPress={() => setJoinInvitationOpen(true)}
        />
        <AccessibleButton
          label="Abrir privacidad y cuenta"
          style={styles.accountLinkButton}
          textStyle={styles.link}
          onPress={() => setShowSettings(true)}
        />
        {invitationModal}
      </SafeAreaView>
    );
  if (!home) return <ActivityIndicator style={{ flex: 1 }} />;
  if (showIssues)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <IssuesPanel
          homeId={home.id}
          members={members.data ?? []}
          onClose={() => setShowIssues(false)}
        />
      </SafeAreaView>
    );
  if (showDocuments)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <DocumentsPanel
          homeId={home.id}
          members={members.data ?? []}
          onClose={() => setShowDocuments(false)}
        />
      </SafeAreaView>
    );
  if (showAlerts)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <AlertsPanel homeId={home.id} onClose={() => setShowAlerts(false)} onInventory={() => { setTab("products"); setShowAlerts(false); }} />
      </SafeAreaView>
    );
  if (showReminders)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <RemindersPanel
          homeId={home.id}
          onClose={() => setShowReminders(false)}
        />
      </SafeAreaView>
    );
  if (showBudget)
    return (
      <SafeAreaView style={[styles.page, wideLayout && styles.pageWide]}>
        <BudgetPanel homeId={home.id} onClose={() => setShowBudget(false)} />
      </SafeAreaView>
    );
  const alertCount =
    (alertSummary.data?.lowStock.length ?? 0) +
    (alertSummary.data?.expiring.length ?? 0);
  const reminderCount =
    reminderSummary.data?.filter((reminder) => !reminder.sentAt).length ?? 0;
  const homeTimeZone = usableHomeTimeZone(home.timeZone);
  const today = homeDay(todayClock, homeTimeZone);
  const actionLabel = tab === "today" ? "Nueva tarea o rutina" : createLabels[resourceKind];
  const openResourceCreator = () => {
    setScheduledDate(homeDay(new Date(), homeTimeZone));
    setScheduledTime(tab === "events" ? "12:00" : "18:00");
    setCreateOpen(true);
  };
  return (
    <SafeAreaView
      style={[
        styles.page,
        wideLayout ? styles.pageWide : styles.pageMobile,
      ]}
    >
      <View style={[styles.header, !wideLayout && styles.headerCompact]}>
        <View pointerEvents="none" style={styles.headerGlow} />
        <View style={[styles.headerTopRow, !wideLayout && styles.headerTopRowCompact]}>
          <View style={styles.headerIdentity}>
            {wideLayout && <Text style={styles.eyebrow}>MI HOGAR</Text>}
            <Text style={[styles.brand, !wideLayout && styles.brandCompact]} accessibilityRole="header" numberOfLines={wideLayout ? undefined : 2}>
              {home.name}
            </Text>
            <View style={styles.realtimeRow}>
              <View
                style={[
                  styles.realtimeDot,
                  realtimeStatus === "connected" && styles.realtimeDotConnected,
                ]}
              />
              <Text
                style={styles.realtimeStatus}
                accessibilityLiveRegion="polite"
              >
                {realtimeStatus === "connected"
                  ? "Sincronización en directo"
                  : realtimeStatus === "reconnecting"
                    ? "Reconectando…"
                    : realtimeStatus === "connecting"
                      ? "Conectando…"
                      : "Sin conexión en directo"}
              </Text>
            </View>
            {offlineCount > 0 && (
              <Text
                style={styles.offlineQueueStatus}
                accessibilityLiveRegion="polite"
              >
                {offlineCount}{" "}
                {offlineCount === 1
                  ? "cambio pendiente"
                  : "cambios pendientes"}
              </Text>
            )}
          </View>
          {!wideLayout && <Pressable
            accessibilityRole="button"
            accessibilityLabel="Más opciones del hogar"
            aria-expanded={shortcutsOpen}
            style={styles.headerActionButton}
            onPress={() => setShortcutsOpen((open) => !open)}
          >
            <Text style={styles.headerActionText}>Más</Text>
          </Pressable>}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cerrar sesión"
            style={[
              styles.logoutButton,
              !wideLayout && styles.logoutButtonMobile,
            ]}
            onPress={async () => {
              const refreshToken = await sessionStorage.get("refreshToken");
              try {
                if (refreshToken)
                  await fetch(`${API}/api/auth/logout`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ refreshToken }),
                  });
              } finally {
                await clearAuthSession();
                await sessionStorage.remove("activeHomeId");
                await offlineQueue.clear();
                onLogout();
              }
            }}
          >
            <Text style={styles.logoutText}>Salir</Text>
          </Pressable>
        </View>
        {(wideLayout || shortcutsOpen) && <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Unirse mediante invitación"
            style={styles.headerActionButton}
            onPress={() => setJoinInvitationOpen(true)}
          >
            <Text style={styles.headerActionText}>＋ Unirme</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Abrir miembros y roles"
            style={styles.headerActionButton}
            onPress={() => setShowMembers(true)}
          >
            <Text style={styles.headerActionText}>Miembros</Text>
          </Pressable>
        </View>}
      </View>
      {(wideLayout || shortcutsOpen) && <>
      <HomeSwitcher
        homes={homes.data}
        activeHomeId={home.id}
        onSelect={selectHome}
        onCreate={() => setHomeCreateOpen(true)}
      />
      <View style={[styles.quickAccessPanel, !wideLayout && styles.quickAccessPanelCompact]}>
        {wideLayout && <View style={styles.panelHeadingRow}>
          <View>
            <Text style={styles.navigationLabel}>ACCESOS RÁPIDOS</Text>
            <Text style={styles.panelHeading}>Todo lo demás, a un toque</Text>
          </View>
        </View>}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.secondaryAccess}
        >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir compras"
          style={styles.secondaryAccessButton}
          onPress={() => {
            setTab("shopping-lists");
            setShortcutsOpen(false);
          }}
        >
          <Text style={styles.secondaryAccessIcon}>⌁</Text>
          <Text style={styles.secondaryAccessText}>Compras</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir presupuesto"
          style={styles.secondaryAccessButton}
          onPress={() => setShowBudget(true)}
        >
          <Text style={styles.secondaryAccessIcon}>€</Text>
          <Text style={styles.secondaryAccessText}>Presupuesto</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir incidencias"
          style={styles.secondaryAccessButton}
          onPress={() => setShowIssues(true)}
        >
          <Text style={styles.secondaryAccessIcon}>!</Text>
          <Text style={styles.secondaryAccessText}>Incidencias</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir documentos"
          style={styles.secondaryAccessButton}
          onPress={() => setShowDocuments(true)}
        >
          <Text style={styles.secondaryAccessIcon}>▤</Text>
          <Text style={styles.secondaryAccessText}>Documentos</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Abrir alertas${alertCount ? `, ${alertCount} pendientes` : ""}`}
          style={[
            styles.secondaryAccessButton,
            alertCount > 0 && styles.secondaryAccessWarning,
          ]}
          onPress={() => setShowAlerts(true)}
        >
          <Text style={styles.secondaryAccessIcon}>◇</Text>
          <Text style={styles.secondaryAccessText}>
            Alertas{alertCount ? ` (${alertCount})` : ""}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Abrir recordatorios${reminderCount ? `, ${reminderCount} pendientes` : ""}`}
          style={[
            styles.secondaryAccessButton,
            reminderCount > 0 && styles.secondaryAccessWarning,
          ]}
          onPress={() => setShowReminders(true)}
        >
          <Text style={styles.secondaryAccessIcon}>◷</Text>
          <Text style={styles.secondaryAccessText}>
            Recordatorios{reminderCount ? ` (${reminderCount})` : ""}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir privacidad y cuenta"
          style={styles.secondaryAccessButton}
          onPress={() => setShowSettings(true)}
        >
          <Text style={styles.secondaryAccessIcon}>○</Text>
          <Text style={styles.secondaryAccessText}>Cuenta</Text>
        </Pressable>
        </ScrollView>
      </View>
      </>}
      {wideLayout ? (
        <View style={styles.primaryNavigationPanel}>
        <Text style={styles.navigationLabel}>ORGANIZA TU HOGAR</Text>
        <View style={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Navegación principal">
        {mainTabs.map((x) => (
          <Pressable
            key={x}
            accessibilityRole="tab"
            accessibilityLabel={labels[x]}
            accessibilityState={{ selected: tab === x }}
            style={[styles.tab, tab === x && styles.activeTab]}
            onPress={() => setTab(x)}
          >
            <Text
              style={[
                styles.tabIcon,
                tab === x && styles.activeTabIcon,
              ]}
            >
              {tabIcons[x]}
            </Text>
            <Text
              style={[styles.tabText, tab === x && styles.activeTabText]}
            >
              {labels[x]}
            </Text>
          </Pressable>
        ))}
        </View>
        {tab !== "meals" && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={styles.createButton}
            onPress={openResourceCreator}
          >
            <Text style={styles.createButtonPlus}>＋</Text>
            <Text style={styles.createButtonText}>{actionLabel}</Text>
          </Pressable>
        )}
        </View>
      ) : (
        tab !== "meals" && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={[styles.createButton, styles.mobileCreateButton]}
            onPress={openResourceCreator}
          >
            <Text style={styles.createButtonPlus}>＋</Text>
            <Text style={styles.createButtonText}>{actionLabel}</Text>
          </Pressable>
        )
      )}
      <View style={[styles.workspacePanel, !wideLayout && styles.workspacePanelCompact]}>
        {tab === "today" ? (
          <TodayPanel
            key={home.id}
            homeId={home.id}
            today={today}
            tomorrow={shiftMealDate(today, 1)}
            timeZone={homeTimeZone}
            tasks={items.data ?? []}
            events={todayEvents.data ?? []}
            meals={todayMeals.data ?? []}
            memberNames={new Map((members.data ?? []).map((member) => [member.userId, member.name]))}
            loading={items.isLoading || todayEvents.isLoading || todayMeals.isLoading}
            failed={items.isError || todayEvents.isError || todayMeals.isError}
            notice={todayNotice}
            activeTaskId={todayAction.isPending ? todayAction.variables.taskId : undefined}
            queuedTaskIds={offlineCount ? queuedTodayTasks : []}
            onRetry={() => { void Promise.all([items.refetch(), todayEvents.refetch(), todayMeals.refetch()]); }}
            onLoadCooking={(mealId) => request(`/api/homes/${home.id}/meals/${mealId}/cooking-preview`)}
            onConfirmCooking={(mealId, ingredients) => request(`/api/homes/${home.id}/meals/${mealId}/cook`, {
              method: "POST", body: JSON.stringify({ items: ingredients }),
            })}
            onCooked={(mealId, result, hasConsumption) => {
              qc.setQueryData<MealItem[]>(["meals", home.id], (current) => current?.map((meal) =>
                meal.id === mealId ? { ...meal, cookedAt: result.cookedAt } : meal));
              for (const resource of ["meals", "products", "alerts", "inventory-batches"]) {
                void qc.invalidateQueries({ queryKey: [resource, home.id] });
              }
              setTodayNotice(result.alreadyCooked ? "El plato ya figuraba como cocinado."
                : hasConsumption ? "Plato cocinado e inventario actualizado." : "Plato marcado como cocinado.");
            }}
            onAction={(action) => todayAction.mutate({ homeId: home.id, supportsSchedule: !!home.timeZone, ...action })}
            onSaveRotation={async (taskId, rotationUserIds) => {
              try {
                await todayAction.mutateAsync({ homeId: home.id, supportsSchedule: !!home.timeZone,
                  taskId, changes: { rotationUserIds } });
              } catch (error) {
                throw new Error(isNetworkError(error) ? "Conéctate a Internet para cambiar los turnos." : messageFrom(error));
              }
            }}
            onStopRoutine={(task) => confirmDestructiveAction(
              "Dejar de repetir",
              `«${task.title}» seguirá pendiente y dejará de generar próximas tareas.`,
              "Dejar de repetir",
              () => todayAction.mutate({ homeId: home.id, supportsSchedule: !!home.timeZone, taskId: task.id, changes: { stopRecurrence: true } }),
            )}
          />
        ) : tab === "events" ? (
        <AgendaCalendar
          events={items.data ?? []}
          tasks={agendaTasks.data ?? []}
          boards={taskBoards.data ?? []}
          members={members.data ?? []}
          homeId={home.id}
          isLoading={items.isLoading || agendaTasks.isLoading}
        />
      ) : tab === "tasks" ? (
        <TaskBoard
          tasks={items.data ?? []}
          members={members.data ?? []}
          homeId={home.id}
          isLoading={items.isLoading || members.isLoading}
        />
      ) : tab === "meals" ? (
        <MealPlanner
          meals={items.data ?? []}
          recipes={recipes.data ?? []}
          homeId={home.id}
          today={today}
          isLoading={items.isLoading || recipes.isLoading}
          onOpenList={(id) => {
            setFocusedShoppingList(id);
            setTab("shopping-lists");
          }}
        />
      ) : tab === "products" ? (
        <InventoryBoard
          products={items.data ?? []}
          homeId={home.id}
          isLoading={items.isLoading}
          loadFailed={items.isError}
          onReload={() => void items.refetch()}
          onOpenList={(id) => {
            setFocusedShoppingList(id);
            setTab("shopping-lists");
          }}
        />
      ) : tab === "shopping-lists" ? (
        <ShoppingBoard
          lists={items.data ?? []}
          homeId={home.id}
          today={today}
          isLoading={items.isLoading}
          focusedListId={focusedShoppingList}
          loadFailed={items.isError}
          onReload={() => void items.refetch()}
        />
      ) : (
        <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 40 }}>
          {items.isLoading ? (
            <ActivityIndicator />
          ) : items.data?.length ? (
            items.data.map((x) => (
              <View key={x.id} style={styles.card}>
                <Text style={styles.cardTitle}>{x.title ?? x.name}</Text>
                <Text style={styles.muted}>
                  {x.status ??
                    x.mealType ??
                    x.location ??
                    "Compartido con el hogar"}
                </Text>
              </View>
            ))
          ) : (
            <View style={styles.empty}>
              <View style={styles.emptyIllustration}>
                <Text style={styles.emptyIllustrationText}>✦</Text>
              </View>
              <Text style={styles.emptyTitle}>Todo listo para empezar</Text>
              <Text style={styles.muted}>
                Añade el primer elemento para este hogar.
              </Text>
            </View>
          )}
        </ScrollView>
        )}
      </View>
      {!wideLayout && (
        <View style={styles.mobileTabBar} accessibilityRole="tablist" accessibilityLabel="Navegación principal">
          {mainTabs.map((x) => (
            <Pressable
              key={x}
              accessibilityRole="tab"
              accessibilityLabel={labels[x]}
              accessibilityState={{ selected: tab === x }}
              style={[
                styles.mobileTab,
                tab === x && styles.mobileTabActive,
              ]}
              onPress={() => {
                setShortcutsOpen(false);
                setTab(x);
              }}
            >
              <Text
                style={[
                  styles.mobileTabIcon,
                  tab === x && styles.mobileTabIconActive,
                ]}
              >
                {tabIcons[x]}
              </Text>
              <Text
                style={[
                  styles.mobileTabText,
                  tab === x && styles.mobileTabTextActive,
                ]}
                numberOfLines={1}
              >
                {labels[x]}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <CreateResourceModal
        visible={createOpen}
        kind={resourceKind}
        title={title}
        date={scheduledDate}
        time={scheduledTime}
        taskSuggestion={taskSuggestion}
        assignee={assignee}
        taskBoardId={taskBoardId}
        reminderMinutes={reminderMinutes}
        productCategory={productCategory}
        productDetails={productDetails}
        productError={tab === "products" && add.error ? messageFrom(add.error) : undefined}
        recentTitles={resourceKind === "tasks" || resourceKind === "events" ? (items.data ?? []).map((item) => item.title ?? "") : []}
        repeatEveryDays={repeatEveryDays}
        onRepeat={(days) => { setRepeatEveryDays(days); if (!days) setRoutineRotation(undefined); }}
        rotation={routineRotation}
        onRotation={setRoutineRotation}
        members={members.data ?? []}
        taskBoards={taskBoards.data ?? []}
        isSaving={add.isPending}
        onTitle={setTitle}
        onDate={setScheduledDate}
        onTime={setScheduledTime}
        onTaskSuggestion={setTaskSuggestion}
        onAssignee={setAssignee}
        onTaskBoard={setTaskBoardId}
        onReminder={setReminderMinutes}
        onProductCategory={setProductCategory}
        onProductDetails={setProductDetails}
        onClose={() => {
          setCreateOpen(false);
          setTitle("");
          setTaskSuggestion("");
          setScheduledTime("18:00");
          setRepeatEveryDays(0);
          setRoutineRotation(undefined);
          setProductCategory(productCategories[0]);
          setProductDetails(initialProductDetails);
          add.reset();
          setTaskBoardId(undefined);
        }}
        onSave={() => add.mutate()}
      />
      <Modal
        visible={homeCreateOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setHomeCreateOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle} accessibilityRole="header">
                Crear otro hogar
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cerrar creación de hogar"
                style={styles.closeButton}
                onPress={() => setHomeCreateOpen(false)}
              >
                <Text style={styles.closeButtonText}>×</Text>
              </Pressable>
            </View>
            <Text style={styles.fieldLabel}>Nombre</Text>
            <TextInput
              style={styles.input}
              accessibilityLabel="Nombre del nuevo hogar"
              placeholder="Ej. Casa del Olivo"
              value={homeName}
              onChangeText={setHomeName}
            />
            <View style={styles.modalActions}>
              <AccessibleButton
                label="Cancelar"
                style={styles.secondaryButton}
                textStyle={styles.secondaryButtonText}
                onPress={() => setHomeCreateOpen(false)}
              />
              <AccessibleButton
                label="Crear hogar"
                busy={createHome.isPending}
                disabled={!homeName.trim()}
                style={styles.button}
                textStyle={styles.buttonText}
                onPress={() => createHome.mutate()}
              />
            </View>
          </View>
        </View>
      </Modal>
      {invitationModal}
    </SafeAreaView>
  );
}
const labels: Record<HomeTab, string> = {
  today: "Hoy",
  tasks: "Tareas",
  events: "Agenda",
  meals: "Menú",
  products: "Inventario",
  "shopping-lists": "Compras",
};
const tabIcons: Record<HomeTab, string> = {
  today: "⌂",
  tasks: "✓",
  events: "◫",
  meals: "◒",
  products: "□",
  "shopping-lists": "⌁",
};
function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <AccessibleButton
      label={label}
      style={styles.button}
      textStyle={styles.buttonText}
      onPress={onPress}
    />
  );
}
function Root() {
  const [ready, setReady] = useState(false),
    [logged, setLogged] = useState(false);
  useEffect(() => {
    const expireSession = () => {
      void offlineQueue.clear();
      void sessionStorage.remove("activeHomeId");
      client.clear();
      setLogged(false);
    };
    unauthorizedListener = expireSession;
    getAccessToken().then((x) => {
      setLogged(!!x);
      setReady(true);
    });
    return () => {
      if (unauthorizedListener === expireSession) unauthorizedListener = null;
    };
  }, []);
  if (!ready) return <ActivityIndicator style={{ flex: 1 }} />;
  return logged ? (
    <HomeApp onLogout={() => setLogged(false)} />
  ) : (
    <Login onDone={() => setLogged(true)} />
  );
}
export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <QueryClientProvider client={client}>
        <StatusBar style="dark" />
        <Root />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F5F0E5", padding: 20 },
  pageWide: { width: "100%", maxWidth: 1180, alignSelf: "center" },
  pageMobile: { padding: 8 },
  authPage: {
    flex: 1,
    overflow: "hidden",
    backgroundColor: "#F6F0E5",
  },
  authPageScroll: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 22,
  },
  authPageScrollCompact: { padding: 12 },
  authGlowTop: {
    position: "absolute",
    width: 360,
    height: 360,
    borderRadius: 180,
    backgroundColor: "#DFE9DB",
    top: -150,
    right: -120,
    opacity: 0.72,
  },
  authGlowBottom: {
    position: "absolute",
    width: 300,
    height: 300,
    borderRadius: 150,
    backgroundColor: "#F2E0CC",
    bottom: -150,
    left: -100,
    opacity: 0.8,
  },
  authFrame: {
    width: "100%",
    maxWidth: 1040,
    alignSelf: "center",
    borderRadius: 30,
    overflow: "hidden",
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#E9E5DC",
    shadowColor: "#4B7056",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.12,
    shadowRadius: 30,
    elevation: 5,
  },
  authFrameWide: { flexDirection: "row", alignItems: "stretch" },
  authHero: {
    padding: 28,
    backgroundColor: "#E7EEE1",
  },
  authHeroWide: { width: "48%", justifyContent: "center", padding: 46 },
  authHeroCompact: { padding: 16 },
  authHeroTitleCompact: { fontSize: 24, lineHeight: 29 },
  authBrandMark: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FDFBFA",
    marginBottom: 22,
  },
  authBrandMarkText: { color: "#416450", fontSize: 28, fontWeight: "900" },
  authEyebrow: {
    color: "#53745D",
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 2,
    marginBottom: 10,
  },
  authHeroTitle: {
    maxWidth: 410,
    color: "#283B32",
    fontSize: 34,
    lineHeight: 40,
    fontWeight: "900",
  },
  authHeroText: {
    maxWidth: 430,
    color: "#586F5F",
    fontSize: 16,
    lineHeight: 24,
    marginTop: 14,
  },
  authFeatureList: { gap: 11, marginTop: 26 },
  authFeatureRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  authFeatureDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: "#4F785B",
  },
  authFeatureText: { color: "#4E6756", fontWeight: "700" },
  authCard: { flex: 1, padding: 28, justifyContent: "center" },
  authCardCompact: { padding: 16 },
  authCardTitle: { color: "#283B32", fontSize: 26, fontWeight: "900" },
  authCardSubtitle: { color: "#61665B", lineHeight: 21, marginTop: 5 },
  authFields: { gap: 12, marginTop: 22, marginBottom: 14 },
  authLinks: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: 4,
    marginTop: 8,
  },
  center: {
    flex: 1,
    backgroundColor: "#FAF6ED",
    padding: 28,
    justifyContent: "center",
    gap: 14,
  },
  header: {
    overflow: "hidden",
    backgroundColor: "#E6EDE1",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 24,
    padding: 22,
    marginBottom: 18,
    shadowColor: "#50775C",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
    elevation: 2,
  },
  headerGlow: {
    position: "absolute",
    width: 210,
    height: 210,
    borderRadius: 105,
    right: -70,
    top: -120,
    backgroundColor: "#F3E2CF",
    opacity: 0.82,
  },
  headerCompact: { padding: 10, marginBottom: 8, borderRadius: 16 },
  headerTopRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  headerTopRowCompact: { gap: 6 },
  headerIdentity: { flex: 1, minWidth: 0 },
  brand: { fontSize: 29, fontWeight: "800", color: "#283B32" },
  brandCompact: { fontSize: 20 },
  subtitle: { fontSize: 17, color: "#5B6658", marginBottom: 14 },
  eyebrow: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.8,
    color: "#51765C",
    marginBottom: 2,
  },
  realtimeRow: { flexDirection: "row", alignItems: "center", marginTop: 6 },
  realtimeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#50775B",
    marginRight: 7,
  },
  realtimeDotConnected: { backgroundColor: "#87AA9A" },
  realtimeStatus: { color: "#5B6658", fontSize: 12, flexShrink: 1 },
  offlineQueueStatus: { color: "#A36B54", fontSize: 12, marginTop: 4 },
  logoutButton: {
    flexShrink: 0,
    zIndex: 2,
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 13,
    borderRadius: 14,
    backgroundColor: "#F8F3EF",
  },
  logoutButtonMobile: { minWidth: 44, minHeight: 44, paddingHorizontal: 8, alignItems: "center" },
  logoutText: { color: "#896557", fontWeight: "800" },
  headerActionButton: {
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 16,
    borderRadius: 15,
    backgroundColor: "#E6EEE3",
  },
  headerActionText: { color: "#4E785B", fontWeight: "800" },
  input: {
    minHeight: 48,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 14,
    padding: 14,
    fontSize: 16,
  },
  button: {
    backgroundColor: "#416450",
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonText: { color: "#FFF", fontWeight: "700", fontSize: 16 },
  link: { color: "#416450", fontWeight: "700", padding: 10 },
  navigationLabel: {
    color: "#5A6D60",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.2,
    marginBottom: 3,
  },
  quickAccessPanel: {
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 22,
    padding: 16,
    marginBottom: 16,
  },
  quickAccessPanelCompact: { padding: 6, marginBottom: 8 },
  panelHeadingRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 13,
  },
  panelHeading: { color: "#283B32", fontSize: 16, fontWeight: "800" },
  primaryNavigationPanel: {
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 22,
    padding: 16,
    marginBottom: 16,
  },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
    marginBottom: 14,
  },
  tab: {
    minHeight: 44,
    minWidth: 94,
    flexGrow: 1,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 17,
    backgroundColor: "#F7F5F1",
    borderWidth: 1,
    borderColor: "#EDEAE3",
  },
  activeTab: { backgroundColor: "#DCE9DB", borderColor: "#4D7A5A" },
  tabIcon: { color: "#596D5F", fontSize: 16, fontWeight: "900" },
  activeTabIcon: { color: "#365642" },
  tabText: { color: "#5A6C60", fontWeight: "600" },
  activeTabText: { color: "#4A7758", fontWeight: "800" },
  workspacePanel: {
    flex: 1,
    minHeight: 260,
    borderRadius: 24,
    backgroundColor: "#FBF8EF",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    padding: 16,
  },
  workspacePanelCompact: { minHeight: 0, padding: 8, borderRadius: 16 },
  mobileCreateButton: { minHeight: 44, paddingVertical: 8, marginBottom: 8, borderRadius: 14 },
  mobileTabBar: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "stretch",
    padding: 3,
    borderRadius: 16,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#E5E0D5",
    shadowColor: "#466850",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.13,
    shadowRadius: 16,
    elevation: 10,
    zIndex: 30,
  },
  mobileTab: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRadius: 16,
  },
  mobileTabActive: { backgroundColor: "#E0EBDE" },
  mobileTabIcon: { color: "#596D5F", fontSize: 17, fontWeight: "900" },
  mobileTabIconActive: { color: "#365642" },
  mobileTabText: { color: "#5C6659", fontSize: 10, fontWeight: "700" },
  mobileTabTextActive: { color: "#466850", fontWeight: "900" },
  composer: { flexDirection: "row", gap: 10, marginBottom: 12 },
  card: {
    backgroundColor: "#FFFDF7",
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#EEEBE3",
  },
  cardTitle: { fontSize: 17, fontWeight: "700", color: "#283B32" },
  muted: { color: "#61665B", marginTop: 5, textAlign: "center" },
  empty: { alignItems: "center", paddingHorizontal: 30, paddingVertical: 46 },
  emptyIllustration: {
    width: 72,
    height: 72,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F2EBE3",
    marginBottom: 18,
    transform: [{ rotate: "-5deg" }],
  },
  emptyIllustrationText: {
    color: "#4F785B",
    fontSize: 32,
    fontWeight: "700",
  },
  emptyTitle: { fontSize: 18, fontWeight: "800", color: "#283B32" },
  calendarScroll: { paddingBottom: 40 },
  agendaViewSelector: {
    flexDirection: "row",
    alignSelf: "center",
    gap: 5,
    padding: 5,
    marginBottom: 16,
    borderRadius: 18,
    backgroundColor: "#EEEBDF",
  },
  agendaViewButton: {
    minHeight: 44,
    minWidth: 118,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  agendaViewButtonActive: {
    backgroundColor: "#FFFDF7",
    shadowColor: "#52745C",
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  agendaViewButtonText: { color: "#5A6D60", fontWeight: "700" },
  agendaViewButtonTextActive: { color: "#4B6954", fontWeight: "900" },
  mealPlannerScroll: { gap: 14, paddingBottom: 40 },
  mealOverviewHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    padding: 20,
    borderRadius: 22,
    backgroundColor: "#F2EFE9",
    borderWidth: 1,
    borderColor: "#E7E3D8",
  },
  mealOverviewTitle: { color: "#283B32", fontSize: 25, fontWeight: "900" },
  mealOverviewSubtitle: { color: "#5A6C60", fontSize: 13, fontWeight: "700", marginTop: 4 },
  mealOverviewMark: { width: 52, height: 52, alignItems: "center", justifyContent: "center", borderRadius: 18, backgroundColor: "#FDFBFA" },
  mealOverviewMarkText: { color: "#416450", fontSize: 24, fontWeight: "900" },
  mealModeSelector: { flexDirection: "row", gap: 6, padding: 5, borderRadius: 17, backgroundColor: "#F0EDE7" },
  mealModeButton: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 13 },
  mealModeButtonActive: { backgroundColor: "#FFFDF7", borderWidth: 1, borderColor: "#E6E2D7" },
  mealModeButtonText: { color: "#5A6C60", fontWeight: "800" },
  mealModeButtonTextActive: { color: "#466850", fontWeight: "900" },
  mealPeriodHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginVertical: 2,
  },
  mealPeriodTitle: {
    color: "#283B32",
    fontSize: 20,
    fontWeight: "900",
    textAlign: "center",
    textTransform: "capitalize",
  },
  mealTodayLink: {
    color: "#416450",
    fontWeight: "800",
    textAlign: "center",
    marginTop: 4,
  },
  mealDailyGrid: { gap: 10 },
  mealWeekGrid: { gap: 12, paddingBottom: 8, paddingRight: 4 },
  weekShoppingToolbar: { alignItems: "flex-start", gap: 8 },
  weekActionButtons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  weekShoppingNotice: { color: "#596A5E", lineHeight: 20 },
  mealDayColumn: {
    width: 238,
    gap: 9,
    borderRadius: 22,
    padding: 12,
    backgroundColor: "#FAF9F6",
    borderWidth: 1,
    borderColor: "#DDD8C9",
  },
  mealDayColumnToday: {
    backgroundColor: "#F2EFE9",
    borderColor: "#4D7A5A",
  },
  mealDayName: {
    color: "#416450",
    fontSize: 13,
    fontWeight: "900",
    textAlign: "center",
    textTransform: "uppercase",
  },
  mealDayDate: {
    color: "#283B32",
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 3,
  },
  mealSlotCard: {
    width: "100%",
    minHeight: 94,
    borderRadius: 17,
    padding: 14,
    borderWidth: 1,
    borderLeftWidth: 5,
    borderColor: "#EBE8E0",
    backgroundColor: "#FFFDF7",
    justifyContent: "space-between",
  },
  mealSlotCardWeek: { minHeight: 86, padding: 11, borderLeftWidth: 3 },
  mealSlotBreakfast: { borderLeftColor: "#DFCCB9" },
  mealSlotLunch: { borderLeftColor: "#4D7A5A" },
  mealSlotSnack: { borderLeftColor: "#E9BC91" },
  mealSlotDinner: { borderLeftColor: "#9FC9B8" },
  mealSlotHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  mealSlotIdentity: { flexDirection: "row", alignItems: "center", gap: 9 },
  mealSlotIcon: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  mealSlotIconBreakfast: { backgroundColor: "#F4EEE8" },
  mealSlotIconLunch: { backgroundColor: "#F0EDE6" },
  mealSlotIconSnack: { backgroundColor: "#FAE9D9" },
  mealSlotIconDinner: { backgroundColor: "#E2F0EA" },
  mealSlotIconText: { color: "#53735D", fontSize: 16, fontWeight: "900" },
  mealSlotLabel: { color: "#445F4C", fontSize: 15, fontWeight: "900" },
  mealSlotAction: { color: "#416450", fontSize: 12, fontWeight: "800" },
  mealSlotTitle: {
    color: "#283B32",
    fontSize: 17,
    fontWeight: "800",
    lineHeight: 23,
    marginTop: 6,
  },
  mealSlotPlaceholder: { color: "#5A6C60", fontSize: 13, marginTop: 10, marginLeft: 43 },
  mealDishRow: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(65, 81, 69, .10)",
  },
  mealDishRecipe: { color: "#416450", fontSize: 11, fontWeight: "700", marginTop: 2 },
  mealDishChevron: { color: "#416450", fontSize: 25, fontWeight: "500" },
  mealEditorDate: {
    color: "#596E5F",
    fontWeight: "700",
    marginBottom: 4,
    textTransform: "capitalize",
  },
  mealDeleteButton: {
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: "#A3523F",
  },
  recipeBook: { gap: 18 },
  recipeBookHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 14 },
  recipeBookHint: { flex: 1, minWidth: 220, color: "#5C6659", lineHeight: 20 },
  recipeBookTitle: { color: "#283B32", fontSize: 24, fontWeight: "900" },
  recipeBookSubtitle: { color: "#5C6659", lineHeight: 20, marginTop: 4, maxWidth: 620 },
  recipeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  recipeCard: {
    width: 280,
    flexGrow: 1,
    minHeight: 160,
    borderRadius: 20,
    padding: 18,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
  },
  recipeCardTop: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  recipeCardTitle: { flex: 1, color: "#283B32", fontSize: 19, fontWeight: "900" },
  recipeCardArrow: { color: "#4D7A5A", fontSize: 26 },
  recipeCardMeta: { color: "#416450", fontWeight: "800", marginTop: 12 },
  recipeIngredientPreview: { color: "#5B6658", lineHeight: 20, marginTop: 12 },
  recipeShoppingButton: { minHeight: 42, justifyContent: "center", alignItems: "center", marginTop: 14, paddingHorizontal: 12, borderRadius: 13, backgroundColor: "#F0EDE6" },
  recipeShoppingButtonText: { color: "#365642", fontWeight: "900", fontSize: 13 },
  recipeEmpty: { alignItems: "center", padding: 36, borderRadius: 22, backgroundColor: "#F6F0E5" },
  recipePicker: { gap: 8, paddingVertical: 4, paddingRight: 8 },
  recipePickerChip: { minHeight: 42, justifyContent: "center", paddingHorizontal: 13, borderRadius: 14, backgroundColor: "#F2F0EA", borderWidth: 1, borderColor: "transparent" },
  recipePickerChipActive: { backgroundColor: "#E6E1D6", borderColor: "#4D7A5A" },
  recipePickerText: { color: "#4B6954", fontWeight: "800" },
  recipeMealPreview: { padding: 13, borderRadius: 15, backgroundColor: "#F5F4F0" },
  recipeMealPreviewTitle: { color: "#466850", fontWeight: "900" },
  recipeMealPreviewText: { color: "#5C6659", lineHeight: 19, marginTop: 5 },
  recipeModalCard: { maxHeight: "94%" },
  recipeForm: { gap: 9, paddingBottom: 10 },
  recipeNumbersRow: { flexDirection: "row", gap: 10 },
  recipeIngredientHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 6 },
  recipeFormTitle: { color: "#283B32", fontSize: 17, fontWeight: "900" },
  recipeIngredientRow: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  recipeIngredientName: { flex: 1, minWidth: 150 },
  recipeQuantityInput: { width: 78 },
  recipeUnitInput: { width: 86 },
  recipeIngredientRemove: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 13, backgroundColor: "#F3ECE5" },
  recipeDescriptionInput: { minHeight: 120, textAlignVertical: "top" },
  monthHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  monthButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#FFF",
    alignItems: "center",
    justifyContent: "center",
  },
  monthButtonText: { fontSize: 28, color: "#2E6B4E", lineHeight: 30 },
  monthTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: "#20352B",
    textTransform: "capitalize",
  },
  weekRow: { flexDirection: "row", marginBottom: 4 },
  weekDay: {
    width: "14.285%",
    textAlign: "center",
    fontSize: 12,
    fontWeight: "700",
    color: "#718078",
  },
  calendarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: "#FFF",
    borderRadius: 18,
    padding: 6,
    borderWidth: 1,
    borderColor: "#ECEAE3",
  },
  dayCell: {
    width: "14.285%",
    minHeight: 58,
    alignItems: "center",
    paddingTop: 7,
    borderRadius: 12,
  },
  selectedDay: { backgroundColor: "#E0F0E6" },
  dayNumber: { fontSize: 14, fontWeight: "600", color: "#2D4137" },
  outsideDay: { color: "#BBC2BD" },
  today: { color: "#2E6B4E", fontWeight: "900" },
  dots: { flexDirection: "row", gap: 3, marginTop: 7 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#E4A85B" },
  taskDot: { backgroundColor: "#4C8B6B" },
  selectedTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#20352B",
    marginTop: 22,
    marginBottom: 10,
    textTransform: "capitalize",
  },
  agendaEntry: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFF",
    borderRadius: 16,
    padding: 15,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: "#ECEAE3",
  },
  agendaEntryMeta: { color: "#61665B", marginTop: 4 },
  entryMarker: {
    width: 5,
    height: 38,
    borderRadius: 4,
    backgroundColor: "#E4A85B",
  },
  taskMarker: { backgroundColor: "#4C8B6B" },
  agendaBoard: { gap: 14 },
  taskBoardPickerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  taskBoardCreateButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 13,
    borderRadius: 14,
    backgroundColor: "#DCE9DB",
  },
  taskBoardCreateText: { color: "#4A7758", fontWeight: "900" },
  taskBoardPicker: { gap: 8, paddingRight: 12 },
  taskBoardChip: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 13,
    borderRadius: 15,
    backgroundColor: "#F5F3EF",
    borderWidth: 1,
    borderColor: "#E9E5DC",
  },
  taskBoardChipActive: {
    backgroundColor: "#E0DBCE",
    borderColor: "#4D7A5A",
  },
  taskBoardChipText: { color: "#486450", fontWeight: "800" },
  taskBoardChipCount: {
    minWidth: 22,
    textAlign: "center",
    color: "#56715E",
    fontSize: 11,
    fontWeight: "900",
    paddingVertical: 3,
    paddingHorizontal: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.65)",
  },
  agendaBoardIntro: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 18,
    borderRadius: 20,
    backgroundColor: "#F3F1ED",
    borderWidth: 1,
    borderColor: "#E7E3D9",
  },
  agendaBoardTitle: { color: "#283B32", fontSize: 20, fontWeight: "900" },
  agendaBoardSubtitle: { color: "#5A6D60", marginTop: 4, lineHeight: 19 },
  agendaBoardTotal: {
    color: "#4E7459",
    fontSize: 12,
    fontWeight: "900",
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "#DCE9DB",
  },
  taskBoardSummaryActions: { alignItems: "flex-end", gap: 7 },
  taskBoardDeleteButton: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: "#F4EDE6",
  },
  taskBoardDeleteText: { color: "#964431", fontSize: 12, fontWeight: "900" },
  agendaSectionTitle: {
    color: "#283B32",
    fontSize: 15,
    fontWeight: "900",
    marginTop: 2,
  },
  agendaEventStrip: { gap: 9, paddingRight: 12 },
  agendaEventCard: {
    width: 180,
    minHeight: 104,
    justifyContent: "space-between",
    padding: 13,
    borderRadius: 17,
    backgroundColor: "#FFF4E8",
    borderWidth: 1,
    borderColor: "#F0DDC7",
  },
  agendaEventDate: {
    color: "#A06F46",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  agendaEventTitle: { color: "#563F36", fontSize: 15, fontWeight: "800" },
  agendaEventTime: { color: "#8C7568", fontSize: 12, fontWeight: "700" },
  agendaBoardEmpty: {
    color: "#5A6C60",
    padding: 14,
    borderRadius: 14,
    backgroundColor: "#FAF9F6",
  },
  agendaColumns: { alignItems: "flex-start", gap: 12, paddingBottom: 8 },
  agendaColumn: {
    minHeight: 300,
    gap: 10,
    padding: 11,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: "#EAE7DE",
  },
  agendaColumnPending: { backgroundColor: "#FBF3E9" },
  agendaColumnInProgress: { backgroundColor: "#F3F1EC" },
  agendaColumnPostponed: { backgroundColor: "#F7F3EE" },
  agendaColumnCompleted: { backgroundColor: "#EAF3ED" },
  agendaColumnHeader: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 3,
  },
  agendaColumnTitle: { color: "#495D4F", fontSize: 14, fontWeight: "900" },
  agendaColumnCount: {
    minWidth: 27,
    textAlign: "center",
    color: "#596E5F",
    fontSize: 12,
    fontWeight: "900",
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.72)",
  },
  agendaColumnEmpty: {
    color: "#5A6C60",
    textAlign: "center",
    paddingVertical: 34,
  },
  agendaTaskCard: {
    gap: 10,
    padding: 13,
    borderRadius: 15,
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#EAE7DE",
    shadowColor: "#3D5143",
    shadowOpacity: 0.06,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 3 },
  },
  agendaTaskTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 7,
  },
  agendaTaskTitle: {
    flex: 1,
    color: "#283B32",
    fontSize: 15,
    fontWeight: "900",
    lineHeight: 20,
  },
  agendaPriority: {
    color: "#6F6570",
    fontSize: 10,
    fontWeight: "900",
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#F2F0EB",
  },
  agendaPriorityHigh: { color: "#94612C", backgroundColor: "#F8E8D4" },
  agendaPriorityUrgent: { color: "#964431", backgroundColor: "#F4EDE6" },
  agendaTaskDescription: { color: "#7B6D7C", fontSize: 12, lineHeight: 18 },
  agendaTaskBoardButton: {
    minHeight: 36,
    alignSelf: "flex-start",
    justifyContent: "center",
    paddingHorizontal: 10,
    borderRadius: 11,
    backgroundColor: "#F3F1EB",
  },
  agendaTaskBoardText: { color: "#52705B", fontSize: 11, fontWeight: "800" },
  agendaTaskMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  agendaTaskMeta: { color: "#817481", fontSize: 11, fontWeight: "700" },
  agendaChecklistSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  agendaChecklistTrack: {
    flex: 1,
    height: 6,
    overflow: "hidden",
    borderRadius: 999,
    backgroundColor: "#F0EDE6",
  },
  agendaChecklistProgress: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#8DB79D",
  },
  agendaChecklistText: { color: "#5A6C60", fontSize: 11, fontWeight: "800" },
  agendaMoveRow: { flexDirection: "row", gap: 8 },
  agendaMoveButton: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: "#EEEBDF",
  },
  agendaMoveButtonText: { color: "#4F6D58", fontSize: 20, fontWeight: "900" },
  taskBoardTemplates: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  taskBoardTemplateChip: {
    minWidth: 140,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: "#EEEBDF",
    borderWidth: 1,
    borderColor: "transparent",
  },
  taskBoardTemplateChipActive: {
    backgroundColor: "#E0DBCE",
    borderColor: "#4D7A5A",
  },
  taskBoardTemplateText: { color: "#4E6B57", fontWeight: "800" },
  taskBoardTemplateCount: { color: "#596E5F", fontSize: 11, marginTop: 3 },
  taskBoardAssignmentOption: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: "#F8F6F3",
    borderWidth: 1,
    borderColor: "#DDD8C9",
  },
  taskBoardAssignmentOptionActive: {
    backgroundColor: "#DCE9DB",
    borderColor: "#4D7A5A",
  },
  taskBoardAssignmentText: { color: "#465D4D", fontWeight: "800" },
  multiline: { minHeight: 92, textAlignVertical: "top" },
  assignees: { flexGrow: 0, marginBottom: 14 },
  memberChip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: "#ECEAE2",
    marginRight: 7,
  },
  memberChipActive: { backgroundColor: "#CBE5D5" },
  taskHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  taskOverview: { gap: 18, paddingBottom: 40 },
  taskOverviewHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    padding: 20,
    borderRadius: 22,
    backgroundColor: "#F2EFE9",
    borderWidth: 1,
    borderColor: "#E7E3D8",
  },
  taskOverviewTitle: { color: "#283B32", fontSize: 24, fontWeight: "900" },
  taskOverviewSubtitle: { color: "#5B6658", lineHeight: 20, marginTop: 5, maxWidth: 680 },
  taskOverviewProgress: { minWidth: 86, alignItems: "center", padding: 12, borderRadius: 18, backgroundColor: "#FDFBFA" },
  taskOverviewProgressValue: { color: "#365642", fontSize: 25, fontWeight: "900" },
  taskOverviewProgressLabel: { color: "#5A6D60", fontSize: 11, fontWeight: "800" },
  taskFilterRow: { gap: 8, paddingRight: 10 },
  taskFilterChip: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: "#F2F0EB", borderWidth: 1, borderColor: "transparent" },
  taskFilterChipActive: { backgroundColor: "#E0DBCE", borderColor: "#4D7A5A" },
  taskFilterText: { color: "#5A6C60", fontWeight: "800" },
  taskFilterTextActive: { color: "#3C5B45", fontWeight: "900" },
  taskFilterCount: { minWidth: 23, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 999, overflow: "hidden", textAlign: "center", color: "#5A6C60", backgroundColor: "#FFFDF7", fontSize: 11, fontWeight: "900" },
  taskFilterCountActive: { color: "#466850", backgroundColor: "#F7F6F3" },
  taskSimpleList: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  taskEmptyState: { alignItems: "center", padding: 38, borderRadius: 22, backgroundColor: "#F6F0E5" },
  taskListsScroll: { gap: 12, paddingBottom: 40, paddingRight: 4 },
  taskListColumn: {
    width: 320,
    minHeight: 220,
    alignSelf: "flex-start",
    gap: 12,
    padding: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: "#E9E5DC",
  },
  taskListHeader: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  taskListTitle: { color: "#283B32", fontSize: 17, fontWeight: "900" },
  taskListCount: {
    minWidth: 30,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#FFFDF7",
    color: "#55725E",
    fontSize: 12,
    fontWeight: "900",
    textAlign: "center",
  },
  taskListCard: { width: "100%", padding: 16 },
  taskListCardWide: { width: "48.8%", flexGrow: 1 },
  taskListItems: { gap: 12, paddingBottom: 4 },
  taskListMeta: { color: "#61665B", fontSize: 12, marginTop: 5 },
  taskChecklistSummary: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 12, paddingHorizontal: 12, borderRadius: 13, backgroundColor: "#F7F5F1" },
  taskChecklistSummaryText: { color: "#5A6D60", fontSize: 12, fontWeight: "700" },
  taskChecklistSummaryAction: { color: "#416450", fontSize: 12, fontWeight: "900" },
  taskListEmpty: {
    color: "#5A6C60",
    textAlign: "center",
    paddingHorizontal: 16,
    paddingVertical: 28,
  },
  checkButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: "#8AA397",
    alignItems: "center",
    justifyContent: "center",
  },
  checkButtonDone: { backgroundColor: "#2E6B4E", borderColor: "#2E6B4E" },
  checkText: { color: "#FFF", fontWeight: "900" },
  completedCard: { opacity: 0.7 },
  completedText: { textDecorationLine: "line-through", color: "#89938E" },
  checklistRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginTop: 12,
    marginLeft: 42,
  },
  smallCheck: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#91A098",
    alignItems: "center",
    justifyContent: "center",
  },
  smallCheckDone: { backgroundColor: "#79A98D", borderColor: "#79A98D" },
  smallCheckText: { fontSize: 12, color: "#FFF", fontWeight: "800" },
  checklistText: { color: "#405148" },
  statusRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 15 },
  statusChip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: "#F0EFEA",
  },
  statusChipActive: { backgroundColor: "#D6EBDD" },
  statusText: { fontSize: 12, fontWeight: "600", color: "#405148" },
  addStepButton: {
    minHeight: 44,
    justifyContent: "center",
    alignSelf: "flex-start",
    marginTop: 12,
    marginLeft: 42,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#E4EFE8",
  },
  addStepButtonText: { fontSize: 13, fontWeight: "700", color: "#2E6B4E" },
  createButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#416450",
    borderRadius: 18,
    padding: 15,
    marginBottom: 20,
    shadowColor: "#365642",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 3,
  },
  createButtonPlus: { fontSize: 20, color: "#FFF", fontWeight: "800" },
  createButtonText: { color: "#FFF", fontWeight: "800", fontSize: 15 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(40,53,45,.38)",
    alignItems: "center",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 520,
    backgroundColor: "#FAF6ED",
    borderRadius: 24,
    padding: 22,
    gap: 10,
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  modalTitle: { fontSize: 24, fontWeight: "800", color: "#18392B" },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#E9E7DF",
    alignItems: "center",
    justifyContent: "center",
  },
  closeButtonText: { fontSize: 26, color: "#526159", lineHeight: 28 },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "700",
    color: "#586455",
    marginTop: 6,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 16,
  },
  secondaryButton: {
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: "#E9E7DF",
  },
  secondaryButtonText: { color: "#405148", fontWeight: "700" },
  accountLinkButton: { marginTop: 10, paddingHorizontal: 10 },
  settingsContent: { gap: 12, paddingBottom: 40 },
  dangerHelp: { color: "#69776F", lineHeight: 21, marginBottom: 8 },
  dangerButton: {
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: "#A3523F",
  },
  dangerButtonText: { color: "#FFF", fontWeight: "800" },
  memberHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  memberIdentity: { flex: 1 },
  roleBadge: {
    borderRadius: 999,
    backgroundColor: "#DDEBE2",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  roleBadgeText: { color: "#2F6A4F", fontSize: 12, fontWeight: "800" },
  memberActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  memberRemoveButton: {
    minHeight: 44,
    justifyContent: "center",
    borderRadius: 14,
    paddingHorizontal: 16,
    backgroundColor: "#F4DDD7",
  },
  memberRemoveText: { color: "#873E30", fontWeight: "800" },
  noticeCard: {
    borderRadius: 16,
    backgroundColor: "#EEF1EC",
    padding: 14,
  },
  invitationResult: { gap: 8, marginTop: 12 },
  invitationLink: {
    borderRadius: 12,
    backgroundColor: "#EEF1EC",
    color: "#2F6A4F",
    padding: 12,
  },
  disabledButton: { opacity: 0.5 },
  inventoryHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  inventoryContent: { gap: 20, paddingBottom: 40 },
  inventoryDeleteAction: { alignSelf: "flex-start", marginTop: 10 },
  inventoryOverview: { flexDirection: "row", alignItems: "center", gap: 14, padding: 20, borderRadius: 22, backgroundColor: "#E6EEE3", borderWidth: 1, borderColor: "#E2DDD1" },
  inventoryOverviewTitle: { color: "#283B32", fontSize: 23, fontWeight: "900", marginTop: 2 },
  inventoryOverviewText: { color: "#5B6658", fontWeight: "700", marginTop: 5 },
  inventorySection: { gap: 10 },
  inventorySectionHeader: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 3 },
  inventorySectionTitle: { color: "#445F4C", fontSize: 18, fontWeight: "900" },
  inventorySectionCount: { minWidth: 28, textAlign: "center", color: "#365642", fontWeight: "900", paddingVertical: 4, paddingHorizontal: 8, borderRadius: 12, backgroundColor: "#E0EBDE" },
  inventoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  inventoryCard: { width: "100%", padding: 16, borderRadius: 18, backgroundColor: "#FFFDF7", borderWidth: 1, borderColor: "#DDD8C9" },
  inventoryCardWide: { width: "48%", flexGrow: 1 },
  inventoryCategoryChips: { gap: 8, paddingVertical: 4, paddingRight: 8 },
  inventoryCategoryOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  inventoryCategoryChip: { minHeight: 42, justifyContent: "center", paddingHorizontal: 13, borderRadius: 14, backgroundColor: "#F3F1ED", borderWidth: 1, borderColor: "transparent" },
  inventoryCategoryChipActive: { backgroundColor: "#E6E1D6", borderColor: "#4D7A5A" },
  inventoryCategoryChipText: { color: "#586455", fontWeight: "700" },
  inventoryCategoryChipTextActive: { color: "#466850", fontWeight: "900" },
  stockBadge: {
    minWidth: 68,
    alignItems: "center",
    backgroundColor: "#E3F0E8",
    padding: 9,
    borderRadius: 14,
  },
  lowStockBadge: { backgroundColor: "#F8DFC7" },
  stockNumber: { fontSize: 19, fontWeight: "900", color: "#20352B" },
  stockUnit: { fontSize: 11, color: "#69776F" },
  stockActions: { flexDirection: "row", gap: 8, marginTop: 15 },
  stockAction: {
    minHeight: 44,
    justifyContent: "center",
    flex: 1,
    alignItems: "center",
    padding: 10,
    borderRadius: 11,
    backgroundColor: "#EEF1EC",
  },
  stockActionText: { fontWeight: "700", color: "#365346" },
  stockRunOutAction: { flex: 1.65, paddingHorizontal: 5, backgroundColor: "#E6EEE3" },
  smallPrimaryButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: "#E1EFE6",
  },
  smallPrimaryText: { fontWeight: "700", color: "#2E6B4E" },
  shoppingListSelector: { flexGrow: 0, flexShrink: 0 },
  shoppingListSurface: { padding: 12, gap: 9 },
  shoppingListTitle: { color: "#283B32", flexShrink: 1, fontSize: 21, fontWeight: "900" },
  shoppingProgressTrack: { height: 7, borderRadius: 5, overflow: "hidden", backgroundColor: "#E6EDE1" },
  shoppingProgressFill: { height: "100%", backgroundColor: "#587B62" },
  shoppingSection: { borderWidth: 1, borderColor: "#E2DDD1", borderRadius: 12, overflow: "hidden" },
  shoppingSectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: "#E6EEE3" },
  shoppingSectionTitle: { flexShrink: 1, color: "#344D3F", fontWeight: "900" },
  shoppingSectionCount: { color: "#586455", fontWeight: "800" },
  shoppingCompactItem: { backgroundColor: "#FFFDF7", borderBottomWidth: 1, borderBottomColor: "#EDE9DF" },
  shoppingCompactRow: { minHeight: 52, flexDirection: "row", alignItems: "center", paddingRight: 4, gap: 2 },
  shoppingCompactDetails: { flex: 1, minWidth: 0, paddingVertical: 5 },
  shoppingCheckTarget: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  shoppingTick: { width: 23, height: 23, borderRadius: 6, borderWidth: 2, borderColor: "#678373", alignItems: "center", justifyContent: "center" },
  shoppingTickDone: { backgroundColor: "#416450", borderColor: "#416450" },
  shoppingTickText: { color: "#FFF", fontWeight: "900" },
  shoppingRowMeta: { color: "#586455", fontSize: 13, lineHeight: 18 },
  shoppingCompactAction: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center", paddingHorizontal: 3 },
  shoppingInlineActions: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 10, paddingBottom: 8 },
  shoppingListHeader: { gap: 8, marginBottom: 8 },
  shoppingListActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  shoppingListActionsWide: { justifyContent: "flex-end", flexShrink: 0 },
  shoppingListDeleteButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 11,
    borderRadius: 11,
    backgroundColor: "#F6F0EA",
  },
  shoppingListDeleteText: { color: "#964431", fontWeight: "800" },
  shoppingName: {
    flex: 1,
    color: "#405145",
    fontSize: 16,
    fontWeight: "800",
  },
  shoppingEditButton: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    borderRadius: 13,
    backgroundColor: "#EEEBDF",
  },
  shoppingEditText: { color: "#4E6B57", fontSize: 12, fontWeight: "800" },
  shoppingDeleteButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    backgroundColor: "#F6F0EA",
  },
  shoppingDeleteText: { color: "#964431", fontSize: 12, fontWeight: "900" },
  shoppingPresetModal: { maxHeight: "92%" },
  shoppingPresetContent: { gap: 10, paddingBottom: 4 },
  shoppingPresetHelp: { color: "#586455", lineHeight: 20 },
  shoppingQuantityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  shoppingQuantityButton: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ECE9E1",
  },
  shoppingQuantityButtonText: {
    color: "#4E6B57",
    fontSize: 24,
    fontWeight: "800",
  },
  shoppingQuantityInput: {
    flex: 1,
    minHeight: 48,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "800",
    color: "#405145",
    backgroundColor: "#FFFDF7",
    borderWidth: 1,
    borderColor: "#DDD8C9",
    borderRadius: 14,
  },
  shoppingDuplicate: { color: "#964431", fontSize: 12, marginTop: 2 },
  inventoryConfirmation: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#F3F1EB",
  },
  inventoryConfirmationTitle: { color: "#405145", fontWeight: "800" },
  receiveButton: {
    marginTop: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#2E6B4E",
    alignItems: "center",
  },
  receiveButtonText: { color: "#FFF", fontWeight: "800" },
  budgetContent: { gap: 14, paddingBottom: 48 },
  panelContent: { gap: 12, paddingBottom: 40 },
  panelToolbar: { gap: 10, backgroundColor: "#FFFDF7", padding: 12, borderWidth: 1, borderColor: "#EEEBE3", borderRadius: 16 },
  panelFilters: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  panelFilter: { minHeight: 44, justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: "#EDEAE3", backgroundColor: "#F8F6F3", paddingHorizontal: 10 },
  panelFilterActive: { backgroundColor: "#ECE9E1", borderColor: "#4D7A5A" },
  panelFilterText: { color: "#41604A", fontWeight: "700" },
  panelMeta: { color: "#5A6C60", lineHeight: 20, marginTop: 4 },
  panelPriority: { alignSelf: "flex-start", backgroundColor: "#F5F0EA", borderRadius: 10, color: "#87513B", fontWeight: "700", paddingHorizontal: 10, paddingVertical: 5, marginTop: 8 },
  panelError: { alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 12, backgroundColor: "#F6F1EB" },
  panelErrorText: { color: "#87513B", lineHeight: 20 },
  panelActionRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 10 },
  panelEditor: { gap: 8, paddingBottom: 12 },
  panelChoiceList: { maxHeight: 160, borderRadius: 12, borderWidth: 1, borderColor: "#EEEBE3" },
  panelChoice: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderBottomWidth: 1, borderColor: "#EEEBE3" },
  budgetMonthNavigation: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#FFFDF7",
    borderRadius: 18,
    padding: 8,
    borderWidth: 1,
    borderColor: "#DDD8C9",
  },
  budgetMonthButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F0EDE7",
    alignItems: "center",
    justifyContent: "center",
  },
  budgetMonthButtonText: { fontSize: 30, color: "#56715E", lineHeight: 32 },
  budgetMonthTitle: {
    color: "#344138",
    fontSize: 18,
    fontWeight: "800",
    textTransform: "capitalize",
  },
  budgetSummaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  budgetSummaryCard: {
    flexGrow: 1,
    minWidth: 140,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: "#DDD8C9",
  },
  budgetIncomeCard: { backgroundColor: "#E9F4EE" },
  budgetExpenseCard: { backgroundColor: "#F6F1EB" },
  budgetSavingsCard: { backgroundColor: "#F3F1EB", width: "100%" },
  budgetSummaryLabel: { color: "#586455", fontWeight: "700", fontSize: 13 },
  budgetSummaryValue: {
    color: "#344138",
    fontWeight: "900",
    fontSize: 21,
    marginTop: 6,
  },
  budgetSavingsValue: {
    color: "#486D59",
    fontWeight: "900",
    fontSize: 28,
    marginTop: 6,
  },
  budgetActions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  budgetIncomeButton: {
    flex: 1,
    minWidth: 150,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 15,
    backgroundColor: "#CFE8DB",
  },
  budgetExpenseButton: {
    flex: 1,
    minWidth: 150,
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 15,
    backgroundColor: "#EFE5DB",
  },
  budgetActionText: { color: "#405145", fontWeight: "800" },
  budgetCategoryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: "#F0EDE6",
  },
  budgetCategoryTotal: { color: "#56715E", fontWeight: "900", fontSize: 16 },
  budgetCategoryTrack: { height: 4, borderRadius: 2, backgroundColor: "#F1EFE9", overflow: "hidden", marginTop: 6 },
  budgetCategoryFill: { height: "100%", backgroundColor: "#4D7A5A", borderRadius: 2 },
  budgetEntryActions: { flexDirection: "row", gap: 4, justifyContent: "flex-end", alignItems: "center" },
  budgetEntryRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: "#F0EDE6",
  },
  budgetEntryTitle: { color: "#344138", fontWeight: "800" },
  budgetEntryAmount: { fontWeight: "900", fontSize: 15 },
  budgetPositive: { color: "#347054" },
  budgetNegative: { color: "#964431" },
  budgetNotes: { color: "#586455", fontSize: 12, marginTop: 3 },
  budgetDelete: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#F6F0EA",
    alignItems: "center",
    justifyContent: "center",
  },
  budgetDeleteText: { color: "#964431", fontSize: 24, lineHeight: 26 },
  budgetModalCard: { maxHeight: "92%" },
  budgetCategoryChips: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  budgetCategoryChip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: "#F0EDE7",
    borderWidth: 1,
    borderColor: "transparent",
  },
  budgetCategoryChipActive: {
    backgroundColor: "#E0DBCE",
    borderColor: "#4D7A5A",
  },
  budgetCategoryChipText: { color: "#56685B", fontWeight: "700" },
  budgetCategoryChipTextActive: { color: "#36553F" },
  multilineInput: { minHeight: 82, textAlignVertical: "top" },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 16,
  },
  secondaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 18,
  },
  backButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#E9E7DF",
  },
  backButtonText: { fontWeight: "700", color: "#365346" },
  issueBadge: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: "#F8DFC7",
  },
  resolvedBadge: { backgroundColor: "#D9ECDF" },
  issueBadgeText: { fontSize: 11, fontWeight: "800", color: "#405148" },
  issueDescription: { color: "#53655C", marginTop: 12, lineHeight: 20 },
  attachmentsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 16,
    marginBottom: 6,
  },
  attachmentTitle: { fontSize: 13, fontWeight: "800", color: "#526159" },
  addAttachmentButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#E4EFE8",
  },
  addAttachmentText: { fontSize: 12, fontWeight: "800", color: "#2E6B4E" },
  attachmentRow: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "#EFEEE8",
    paddingVertical: 9,
  },
  attachmentInfo: { flex: 1, paddingRight: 8 },
  attachmentName: { fontWeight: "700", color: "#31473C" },
  attachmentMeta: { fontSize: 12, color: "#7B8881", marginTop: 3 },
  deleteAttachmentButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "#F5E7E2",
    alignItems: "center",
    justifyContent: "center",
  },
  deleteAttachmentText: { fontSize: 22, color: "#A3523F", lineHeight: 24 },
  attachmentHelp: { color: "#607168", lineHeight: 20, marginVertical: 7 },
  filePickerButton: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "#7FA28F",
    borderRadius: 14,
    padding: 16,
    alignItems: "center",
    backgroundColor: "#F1F7F3",
  },
  filePickerText: { fontWeight: "800", color: "#2E6B4E" },
  selectedFile: {
    backgroundColor: "#FFF",
    borderRadius: 12,
    padding: 13,
    borderWidth: 1,
    borderColor: "#E3E2DA",
  },
  privacyRow: { flexDirection: "row", gap: 8, marginTop: 8 },
  privacyOption: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderRadius: 12,
    backgroundColor: "#E9E7DF",
    alignItems: "center",
  },
  privacyOptionActive: {
    backgroundColor: "#CBE5D5",
    borderWidth: 1,
    borderColor: "#84AD95",
  },
  privacyOptionText: { fontSize: 13, fontWeight: "700", color: "#365346" },
  documentFile: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F5F6F2",
    borderRadius: 12,
    padding: 12,
    marginTop: 14,
  },
  documentOpen: { fontSize: 26, color: "#2E6B4E" },
  documentAccess: { fontSize: 12, color: "#607168", marginTop: 9 },
  documentActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 12,
  },
  deleteDocumentButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: "#F5E7E2",
  },
  deleteDocumentText: { fontSize: 12, fontWeight: "700", color: "#A3523F" },
  modalScroll: {
    flexGrow: 1,
    justifyContent: "center",
    width: "100%",
    alignItems: "center",
    paddingVertical: 20,
  },
  batchButton: {
    marginTop: 10,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 11,
    backgroundColor: "#E4EFE8",
  },
  batchButtonText: { fontWeight: "800", color: "#2E6B4E" },
  sectionTitle: {
    fontSize: 19,
    fontWeight: "800",
    color: "#20352B",
    marginTop: 7,
  },
  expiryAction: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: "#F5E7E2",
  },
  expiryActionText: { fontWeight: "800", color: "#A3523F" },
  secondaryAccess: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 0,
    paddingRight: 4,
  },
  secondaryAccessButton: {
    minHeight: 44,
    width: 152,
    flexDirection: "row",
    justifyContent: "flex-start",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: "#F8F3EF",
    borderWidth: 1,
    borderColor: "#EEE3D9",
  },
  secondaryAccessIcon: {
    width: 24,
    color: "#52755C",
    fontSize: 17,
    fontWeight: "900",
    textAlign: "center",
  },
  secondaryAccessWarning: {
    backgroundColor: "#F3ECE4",
    borderColor: "#E7D9CA",
  },
  secondaryAccessText: { fontWeight: "700", color: "#56715E" },
  notificationHelp: { color: "#586455", lineHeight: 19, marginBottom: 14 },
  reminderError: { fontSize: 12, color: "#A3523F", marginTop: 6 },
  scannerPage: { flex: 1, backgroundColor: "#FAF6ED", padding: 20 },
  scanButton: {
    padding: 12,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: "#DDEBE3",
    marginBottom: 0,
  },
  scanButtonText: { fontWeight: "800", color: "#24583F" },
  manualBarcode: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    marginBottom: 14,
  },
  cameraFrame: {
    flex: 1,
    minHeight: 360,
    borderRadius: 22,
    overflow: "hidden",
    backgroundColor: "#14231C",
  },
  camera: { flex: 1 },
  scanGuide: {
    position: "absolute",
    left: "10%",
    right: "10%",
    top: "32%",
    height: 150,
    borderWidth: 3,
    borderColor: "#DFF4E7",
    borderRadius: 18,
  },
  cameraHelp: {
    position: "absolute",
    bottom: 24,
    left: 20,
    right: 20,
    textAlign: "center",
    color: "#FFF",
    fontWeight: "800",
  },
  scanResult: {
    gap: 14,
    backgroundColor: "#FFF",
    borderRadius: 20,
    padding: 22,
  },
  barcodeText: {
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: 1,
    color: "#365346",
  },
});
