import type { ComponentType } from 'react';
import type { ScreenName } from '../providers/NavProvider';
import { SplashScreen } from '../screens/SplashScreen';
import { HomeScreen } from '../screens/HomeScreen';
// Discovery
import { TaskDetailScreen } from '../screens/TaskDetailScreen';
import { DetailSheetScreen } from '../screens/DetailSheetScreen';
// Onboarding (Haiku agent)
import { AccessScreen } from '../screens/AccessScreen';
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { IntroScreen } from '../screens/IntroScreen';
// Task flow (Sonnet agent)
import { CreateScreen } from '../screens/CreateScreen';
import { PostDetailsScreen } from '../screens/PostDetailsScreen';
import { CompareScreen } from '../screens/CompareScreen';
import { MyQuotesScreen } from '../screens/MyQuotesScreen';
import { ConfirmScreen } from '../screens/ConfirmScreen';
import { EscrowScreen } from '../screens/EscrowScreen';
import { InvitesScreen } from '../screens/InvitesScreen';
// Active work (Sonnet agent)
import { SwipeScreen } from '../screens/SwipeScreen';
import { ActiveScreen } from '../screens/ActiveScreen';
import { ChatScreen } from '../screens/ChatScreen';
import { ReviewScreen } from '../screens/ReviewScreen';
import { ReviewSentScreen } from '../screens/ReviewSentScreen';
// Money & profile (Sonnet agent)
import { SpendingScreen } from '../screens/SpendingScreen';
import { MoneyScreen } from '../screens/MoneyScreen';
import { OrdersScreen } from '../screens/OrdersScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { AnalyticsScreen } from '../screens/AnalyticsScreen';
import { PromoteScreen } from '../screens/PromoteScreen';
import { PromotionsScreen } from '../screens/PromotionsScreen';
import { SearchScreen } from '../screens/SearchScreen';
// Second wave: AI posting, explore, my tasks and the account surfaces
import { AiPostScreen } from '../screens/AiPostScreen';
import { ExploreScreen } from '../screens/ExploreScreen';
import { NearMapScreen } from '../screens/NearMapScreen';
import { MyTasksScreen } from '../screens/MyTasksScreen';
import { TaskManageScreen } from '../screens/TaskManageScreen';
import { NotificationsScreen } from '../screens/NotificationsScreen';
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';
import { PrivacyDataScreen } from '../screens/PrivacyDataScreen';
import { InboxScreen } from '../screens/InboxScreen';
import { AccountScreen } from '../screens/AccountScreen';
import { HelpScreen } from '../screens/HelpScreen';
import { TicketScreen } from '../screens/TicketScreen';
import { ContactScreen } from '../screens/ContactScreen';
import { HelpArticleScreen } from '../screens/HelpArticleScreen';
import { PricingScreen } from '../screens/PricingScreen';
import { DisputesScreen } from '../screens/DisputesScreen';
import { ProfileEditScreen } from '../screens/ProfileEditScreen';
import { PublicProfileScreen } from '../screens/PublicProfileScreen';
import { SavedScreen } from '../screens/SavedScreen';
import { WorkerSetupScreen } from '../screens/WorkerSetupScreen';
import { ListingEditScreen } from '../screens/ListingEditScreen';
import { CopyrightScreen } from '../screens/CopyrightScreen';
import { ContactUsScreen, PrivacyScreen, RefundsScreen, ShippingScreen, TermsScreen } from '../screens/LegalScreens';
import { SupportScreen } from '../screens/SupportScreen';
import { CrewScreen } from '../screens/CrewScreen';
import { RegularsScreen } from '../screens/RegularsScreen';
import { StreaksScreen } from '../screens/StreaksScreen';
import { IdeasScreen } from '../screens/IdeasScreen';
import { IdeaDetailScreen } from '../screens/IdeaDetailScreen';
import { BigDayScreen } from '../screens/BigDayScreen';
import { PickUsernameScreen } from '../screens/PickUsernameScreen';


// Registry. A name with no screen falls back to Placeholder (none today; registry.test.ts keeps it so).
// Getters, not plain values: with inline requires (metro.config.js) a screen's file is loaded the first time
// it is asked for. A plain `name: Screen` would load every screen as soon as this list is read.
export const REGISTRY: Partial<Record<ScreenName, ComponentType>> = {
  get splash() { return SplashScreen; },
  get home() { return HomeScreen; },
  // One way in for everyone: new and returning people share this screen.
  get intro() { return IntroScreen; },
  get welcome() { return AccessScreen; },
  get signup() { return AccessScreen; },
  get setup() { return OnboardingScreen; },
  get pickUsername() { return PickUsernameScreen; },
  get taskDetail() { return TaskDetailScreen; },
  get detailSheet() { return DetailSheetScreen; },
  get create() { return CreateScreen; },
  get postDetails() { return PostDetailsScreen; },
  get compare() { return CompareScreen; },
  get myQuotes() { return MyQuotesScreen; },
  get confirm() { return ConfirmScreen; },
  get escrow() { return EscrowScreen; },
  get invites() { return InvitesScreen; },
  get swipe() { return SwipeScreen; },
  get active() { return ActiveScreen; },
  get chat() { return ChatScreen; },
  get review() { return ReviewScreen; },
  get reviewSent() { return ReviewSentScreen; },
  get money() { return MoneyScreen; },
  get orders() { return OrdersScreen; },
  get profile() { return ProfileScreen; },
  get analytics() { return AnalyticsScreen; },
  get spending() { return SpendingScreen; },
  get promote() { return PromoteScreen; },
  get promotions() { return PromotionsScreen; },
  get search() { return SearchScreen; },
  get aiPost() { return AiPostScreen; },
  get explore() { return ExploreScreen; },
  get myTasks() { return MyTasksScreen; },
  get taskManage() { return TaskManageScreen; },
  get notifications() { return NotificationsScreen; },
  get notificationSettings() { return NotificationSettingsScreen; },
  get privacyData() { return PrivacyDataScreen; },
  get inbox() { return InboxScreen; },
  get account() { return AccountScreen; },
  get help() { return HelpScreen; },
  get ticket() { return TicketScreen; },
  get contact() { return ContactScreen; },
  get helpArticle() { return HelpArticleScreen; },
  get pricing() { return PricingScreen; },
  get disputes() { return DisputesScreen; },
  get profileEdit() { return ProfileEditScreen; },
  get publicProfile() { return PublicProfileScreen; },
  get saved() { return SavedScreen; },
  get nearMap() { return NearMapScreen; },
  get workerSetup() { return WorkerSetupScreen; },
  get listing() { return ListingEditScreen; },
  get crew() { return CrewScreen; },
  get regulars() { return RegularsScreen; },
  get streaks() { return StreaksScreen; },
  get ideas() { return IdeasScreen; },
  get ideaDetail() { return IdeaDetailScreen; },
  get bigDay() { return BigDayScreen; },
  get copyright() { return CopyrightScreen; },
  get terms() { return TermsScreen; },
  get privacy() { return PrivacyScreen; },
  get refunds() { return RefundsScreen; },
  get shipping() { return ShippingScreen; },
  get 'contact-us'() { return ContactUsScreen; },
  get support() { return SupportScreen; },
};
