import type { ComponentType } from 'react';
import type { ScreenName } from '../providers/NavProvider';
import { lazyScreen } from './lazyScreen';
// In the first script: the screens a visit starts on (splash, sign-in, Home, a shared task link) and the
// tabs people switch to straight away.
import { SplashScreen } from '../screens/SplashScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { TaskDetailScreen } from '../screens/TaskDetailScreen';
import { DetailSheetScreen } from '../screens/DetailSheetScreen';
import { AccessScreen } from '../screens/AccessScreen';
import { IntroScreen } from '../screens/IntroScreen';
import { CreateScreen } from '../screens/CreateScreen';
import { ExploreScreen } from '../screens/ExploreScreen';
import { MyTasksScreen } from '../screens/MyTasksScreen';
import { ProfileScreen } from '../screens/ProfileScreen';

/*
 * The website's screen list (the phone apps use registry.tsx). Every other screen is its own file, fetched the
 * first time it is opened (speed review J1, C2, D5): money, the map, AI posting, legal and help pages, and the
 * rarely used ones. A screen added here must also be added to registry.tsx (registry.test.ts checks both).
 */
const OnboardingScreen = lazyScreen(() => import('../screens/OnboardingScreen').then((m) => m.OnboardingScreen));
const PickUsernameScreen = lazyScreen(() => import('../screens/PickUsernameScreen').then((m) => m.PickUsernameScreen));
const PostDetailsScreen = lazyScreen(() => import('../screens/PostDetailsScreen').then((m) => m.PostDetailsScreen));
const CompareScreen = lazyScreen(() => import('../screens/CompareScreen').then((m) => m.CompareScreen));
const MyQuotesScreen = lazyScreen(() => import('../screens/MyQuotesScreen').then((m) => m.MyQuotesScreen));
const ConfirmScreen = lazyScreen(() => import('../screens/ConfirmScreen').then((m) => m.ConfirmScreen));
const EscrowScreen = lazyScreen(() => import('../screens/EscrowScreen').then((m) => m.EscrowScreen));
const InvitesScreen = lazyScreen(() => import('../screens/InvitesScreen').then((m) => m.InvitesScreen));
const SwipeScreen = lazyScreen(() => import('../screens/SwipeScreen').then((m) => m.SwipeScreen));
const ActiveScreen = lazyScreen(() => import('../screens/ActiveScreen').then((m) => m.ActiveScreen));
const ChatScreen = lazyScreen(() => import('../screens/ChatScreen').then((m) => m.ChatScreen));
const ReviewScreen = lazyScreen(() => import('../screens/ReviewScreen').then((m) => m.ReviewScreen));
const ReviewSentScreen = lazyScreen(() => import('../screens/ReviewSentScreen').then((m) => m.ReviewSentScreen));
const MoneyScreen = lazyScreen(() => import('../screens/MoneyScreen').then((m) => m.MoneyScreen));
const SpendingScreen = lazyScreen(() => import('../screens/SpendingScreen').then((m) => m.SpendingScreen));
const OrdersScreen = lazyScreen(() => import('../screens/OrdersScreen').then((m) => m.OrdersScreen));
const AnalyticsScreen = lazyScreen(() => import('../screens/AnalyticsScreen').then((m) => m.AnalyticsScreen));
const PromoteScreen = lazyScreen(() => import('../screens/PromoteScreen').then((m) => m.PromoteScreen));
const PromotionsScreen = lazyScreen(() => import('../screens/PromotionsScreen').then((m) => m.PromotionsScreen));
const SearchScreen = lazyScreen(() => import('../screens/SearchScreen').then((m) => m.SearchScreen));
const AiPostScreen = lazyScreen(() => import('../screens/AiPostScreen').then((m) => m.AiPostScreen));
const NearMapScreen = lazyScreen(() => import('../screens/NearMapScreen').then((m) => m.NearMapScreen));
const TaskManageScreen = lazyScreen(() => import('../screens/TaskManageScreen').then((m) => m.TaskManageScreen));
const NotificationsScreen = lazyScreen(() => import('../screens/NotificationsScreen').then((m) => m.NotificationsScreen));
const NotificationSettingsScreen = lazyScreen(() => import('../screens/NotificationSettingsScreen').then((m) => m.NotificationSettingsScreen));
const PrivacyDataScreen = lazyScreen(() => import('../screens/PrivacyDataScreen').then((m) => m.PrivacyDataScreen));
const InboxScreen = lazyScreen(() => import('../screens/InboxScreen').then((m) => m.InboxScreen));
const AccountScreen = lazyScreen(() => import('../screens/AccountScreen').then((m) => m.AccountScreen));
const HelpScreen = lazyScreen(() => import('../screens/HelpScreen').then((m) => m.HelpScreen));
const TicketScreen = lazyScreen(() => import('../screens/TicketScreen').then((m) => m.TicketScreen));
const ContactScreen = lazyScreen(() => import('../screens/ContactScreen').then((m) => m.ContactScreen));
const HelpArticleScreen = lazyScreen(() => import('../screens/HelpArticleScreen').then((m) => m.HelpArticleScreen));
const PricingScreen = lazyScreen(() => import('../screens/PricingScreen').then((m) => m.PricingScreen));
const DisputesScreen = lazyScreen(() => import('../screens/DisputesScreen').then((m) => m.DisputesScreen));
const ProfileEditScreen = lazyScreen(() => import('../screens/ProfileEditScreen').then((m) => m.ProfileEditScreen));
const PublicProfileScreen = lazyScreen(() => import('../screens/PublicProfileScreen').then((m) => m.PublicProfileScreen));
const SavedScreen = lazyScreen(() => import('../screens/SavedScreen').then((m) => m.SavedScreen));
const WorkerSetupScreen = lazyScreen(() => import('../screens/WorkerSetupScreen').then((m) => m.WorkerSetupScreen));
const ListingEditScreen = lazyScreen(() => import('../screens/ListingEditScreen').then((m) => m.ListingEditScreen));
const CopyrightScreen = lazyScreen(() => import('../screens/CopyrightScreen').then((m) => m.CopyrightScreen));
const TermsScreen = lazyScreen(() => import('../screens/LegalScreens').then((m) => m.TermsScreen));
const PrivacyScreen = lazyScreen(() => import('../screens/LegalScreens').then((m) => m.PrivacyScreen));
const RefundsScreen = lazyScreen(() => import('../screens/LegalScreens').then((m) => m.RefundsScreen));
const ShippingScreen = lazyScreen(() => import('../screens/LegalScreens').then((m) => m.ShippingScreen));
const ContactUsScreen = lazyScreen(() => import('../screens/LegalScreens').then((m) => m.ContactUsScreen));
const SupportScreen = lazyScreen(() => import('../screens/SupportScreen').then((m) => m.SupportScreen));
const CrewScreen = lazyScreen(() => import('../screens/CrewScreen').then((m) => m.CrewScreen));
const RegularsScreen = lazyScreen(() => import('../screens/RegularsScreen').then((m) => m.RegularsScreen));
const StreaksScreen = lazyScreen(() => import('../screens/StreaksScreen').then((m) => m.StreaksScreen));
const IdeasScreen = lazyScreen(() => import('../screens/IdeasScreen').then((m) => m.IdeasScreen));
const IdeaDetailScreen = lazyScreen(() => import('../screens/IdeaDetailScreen').then((m) => m.IdeaDetailScreen));
const BigDayScreen = lazyScreen(() => import('../screens/BigDayScreen').then((m) => m.BigDayScreen));

// Plain values: a lazy screen is a small wrapper, so reading this list fetches nothing.
export const REGISTRY: Partial<Record<ScreenName, ComponentType>> = {
  splash: SplashScreen,
  home: HomeScreen,
  intro: IntroScreen,
  welcome: AccessScreen,
  signup: AccessScreen,
  setup: OnboardingScreen,
  pickUsername: PickUsernameScreen,
  taskDetail: TaskDetailScreen,
  detailSheet: DetailSheetScreen,
  create: CreateScreen,
  postDetails: PostDetailsScreen,
  compare: CompareScreen,
  myQuotes: MyQuotesScreen,
  confirm: ConfirmScreen,
  escrow: EscrowScreen,
  invites: InvitesScreen,
  swipe: SwipeScreen,
  active: ActiveScreen,
  chat: ChatScreen,
  review: ReviewScreen,
  reviewSent: ReviewSentScreen,
  money: MoneyScreen,
  orders: OrdersScreen,
  profile: ProfileScreen,
  analytics: AnalyticsScreen,
  spending: SpendingScreen,
  promote: PromoteScreen,
  promotions: PromotionsScreen,
  search: SearchScreen,
  aiPost: AiPostScreen,
  explore: ExploreScreen,
  myTasks: MyTasksScreen,
  taskManage: TaskManageScreen,
  notifications: NotificationsScreen,
  notificationSettings: NotificationSettingsScreen,
  privacyData: PrivacyDataScreen,
  inbox: InboxScreen,
  account: AccountScreen,
  help: HelpScreen,
  ticket: TicketScreen,
  contact: ContactScreen,
  helpArticle: HelpArticleScreen,
  pricing: PricingScreen,
  disputes: DisputesScreen,
  profileEdit: ProfileEditScreen,
  publicProfile: PublicProfileScreen,
  saved: SavedScreen,
  nearMap: NearMapScreen,
  workerSetup: WorkerSetupScreen,
  listing: ListingEditScreen,
  crew: CrewScreen,
  regulars: RegularsScreen,
  streaks: StreaksScreen,
  ideas: IdeasScreen,
  ideaDetail: IdeaDetailScreen,
  bigDay: BigDayScreen,
  copyright: CopyrightScreen,
  terms: TermsScreen,
  refunds: RefundsScreen,
  shipping: ShippingScreen,
  'contact-us': ContactUsScreen,
  privacy: PrivacyScreen,
  support: SupportScreen,
};
