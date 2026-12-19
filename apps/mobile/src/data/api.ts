
/**
 * Every read and write the app performs, by name.
 *
 * Each function here asks the server (supabase/functions/api) to do one named
 * thing and returns what it answers. Which tables, filters, checks and
 * calculations sit behind a name is decided on the server and is not part of
 * this bundle. The types below are compile-time only and do not ship.
 */

export { guestGate } from './api/core';
export type { Task, Bid, Assignment, Profile } from './api/core';
export { kindFor, listOpenTasks, listMyTasks, listMyBids, listMyAssignments, myPastCounts, listBidsForTask, type BidWithWorker, listTaskOffers, countBidsByTask } from './api/taskLists';
export type { TaskKind, MyBid, MyAssignment, TaskOfferPeek, TaskOfferBoard } from './api/taskLists';
export { searchTasks, searchSuggest, searchFallbacks, attachPosters, searchTasksWithPosters, homeFeed, listWithPosters } from './api/search';
export type { TaskSearch, TaskWithPoster, SearchChip, SearchSuggestion, SearchSuggestResult, SearchSuggestInput, SearchFallbacks, SearchFallbacksInput, HomeFeed, PosterList } from './api/search';
export { getTask, getTaskDetail, myTaskPeople, getEscrowHeld } from './api/taskDetail';
export type { TaskDetail, MyReview, MyTaskPerson } from './api/taskDetail';
export { getMoneyMode, getTaskHold, getTaskInvites, inviteHelpers, cancelInvite, acceptInvite, declineInvite, withdrawOffer, declineOffer, getMoneyLedger, getMyPayouts } from './api/money';
export type { PayeeStatus, MoneyMode, TaskHoldStatus, TaskHold, MoneyLedgerRow, MoneyLedger, MoneyHeldTask, InviteStatus, InviteRoundStatus, TaskInvites, MyPayout } from './api/money';
export { listReviewsAbout, getPosterStats, countNeedsAttention, getProfile, primeProfile, forgetProfile, postSignInRoute } from './api/profiles';
export type { Review, PosterStats } from './api/profiles';
export { isAdmin, platformStats } from './api/analytics';
export type { PlatformStats } from './api/analytics';
export { chatState, listMessages, sendMessage, taskContactPhone, CHAT_MEDIA_PREFIX, subscribeToMessages } from './api/messages';
export type { Message } from './api/messages';
export { createTask, placeBid, getMyBid, updateBid, canQuoteOn, myBidTaskIds, isDuplicateOffer, updateProfile } from './api/tasksWrite';
export type { NewTask, PosterOptionsInput, QuoteVerdict, ProfileEdits } from './api/tasksWrite';
export { lockBid, isOfferChanged, offerChangedMessage, startTask, markWorkDone, confirmRelease, requestRevision, cancelTask, dropUnpaidHire, openDispute, submitReview } from './api/lifecycle';
export { promotableTasks, PROMOTABLE_PAGE, promotableTasksPage, DEFAULT_PROMOTION_TIERS, promotionTiers, budgetsForMode } from './api/promotable';
export type { PromotableTask, PromotablePost, PromotionTiers } from './api/promotable';
export { myStats } from './api/stats';
export type { PosterStatsMine, WorkerStatsMine, MyStats } from './api/stats';
export { startPromotion, activatePromotion, cancelPromotion, listPromotions, adAuctionRanks, recordAdImpression, recordAdClick, promotionQuote, setPromoAlerts, promotedLive, recordPromoView, promotionResults } from './api/promotions';
export type { Promotion, PromotionQuote, PromotedLive, PromoSurface, PromotionResults } from './api/promotions';
export { createPaymentLink, moneyCheckout, moneyFundCheckout, moneyFundSync, moneySync, moneyPayoutSetup, moneyPayoutStatus, moneySettle, syncPayment } from './api/payments';
export type { PaymentLink, PaymentCheck, MoneyCheckout, InviteCheckout, PayoutSetupInput } from './api/payments';
export { createListing, updateListing, removeListing } from './api/listings';
export type { ListingInput } from './api/listings';
export { submitProof, reportContent, blockUser, listBlockedUsers, unblockUser, getProof, listProofs } from './api/proof';
export type { Proof, BlockedUser } from './api/proof';
export { crewOverview, listCrewMessages, sendCrewMessage, myRegulars, loadMyRegulars, notifyHelperAboutTask, notifyRegularsAboutTask, removeRegular, setRepeat, setTaskDue, setTaskClosed, raiseTopUp, workerProofPhotos, myStreaks, setWeeklyGoal } from './api/crewRegulars';
export type { CrewSlot, CrewMessage, Regular, RegularsNotified, ProofPhotos, Streaks } from './api/crewRegulars';
export { huntFinds, huntCounts, huntLook, huntSendFind, huntAcceptFind, huntDeclineFind, huntAskPart } from './api/hunt';
export type { HuntFind, HuntCounts } from './api/hunt';
