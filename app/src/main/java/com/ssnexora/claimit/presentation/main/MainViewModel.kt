package com.ssnexora.claimit.presentation.main

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ssnexora.claimit.core.dispatchers.CoroutineDispatchers
import com.ssnexora.claimit.domain.model.Claim
import com.ssnexora.claimit.domain.model.ClaimStatus
import com.ssnexora.claimit.domain.model.DeviceSession
import com.ssnexora.claimit.domain.model.ItemPost
import com.ssnexora.claimit.domain.model.ModerationAudit
import com.ssnexora.claimit.domain.model.NotificationItem
import com.ssnexora.claimit.domain.model.ReportReason
import com.ssnexora.claimit.domain.model.ReportStatus
import com.ssnexora.claimit.domain.model.ReportedContent
import com.ssnexora.claimit.domain.model.TargetType
import com.ssnexora.claimit.domain.model.User
import com.ssnexora.claimit.domain.model.UserRole
import com.ssnexora.claimit.domain.repository.AuthRepository
import com.ssnexora.claimit.domain.repository.ClaimRepository
import com.ssnexora.claimit.domain.repository.ItemRepository
import com.ssnexora.claimit.domain.repository.ModerationRepository
import com.ssnexora.claimit.domain.repository.NotificationRepository
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class MainViewModel(
    val authRepository: AuthRepository,
    val itemRepository: ItemRepository,
    val claimRepository: ClaimRepository,
    val moderationRepository: ModerationRepository,
    val notificationRepository: NotificationRepository,
    private val dispatchers: CoroutineDispatchers
) : ViewModel() {

    init {
        startAutoRefreshLoop()
    }

    private fun startAutoRefreshLoop() {
        viewModelScope.launch(dispatchers.io) {
            while (isActive) {
                try {
                    itemRepository.refreshItems()
                } catch (_: Exception) {}
                delay(4000L)
            }
        }
    }

    val currentUserState: StateFlow<User?> = authRepository.currentUserState

    private val _authError = MutableStateFlow<String?>(null)
    val authError: StateFlow<String?> = _authError.asStateFlow()

    private val _isAuthLoading = MutableStateFlow(false)
    val isAuthLoading: StateFlow<Boolean> = _isAuthLoading.asStateFlow()

    private val _currentSessionId = MutableStateFlow<String?>(null)
    val currentSessionId: StateFlow<String?> = _currentSessionId.asStateFlow()

    private val _isSessionRevoked = MutableStateFlow(false)
    val isSessionRevoked: StateFlow<Boolean> = _isSessionRevoked.asStateFlow()

    private var sessionObserverJob: Job? = null

    @OptIn(ExperimentalCoroutinesApi::class)
    val userNotifications: StateFlow<List<NotificationItem>> = currentUserState.flatMapLatest { user ->
        val userId = user?.id ?: ""
        if (userId.isBlank()) kotlinx.coroutines.flow.flowOf(emptyList()) else notificationRepository.getNotificationsForUser(userId)
    }.stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    val unreadNotificationCount: StateFlow<Int> = userNotifications.map { list ->
        list.count { !it.isRead }
    }.stateIn(viewModelScope, SharingStarted.Lazily, 0)

    @OptIn(ExperimentalCoroutinesApi::class)
    val mySubmittedClaims: StateFlow<List<Claim>> = currentUserState.flatMapLatest { user ->
        val userId = user?.id ?: ""
        if (userId.isBlank()) kotlinx.coroutines.flow.flowOf(emptyList()) else claimRepository.getClaimsForUser(userId)
    }.stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    @OptIn(ExperimentalCoroutinesApi::class)
    val incomingClaimsToReview: StateFlow<List<Claim>> = currentUserState.flatMapLatest { user ->
        val userId = user?.id ?: ""
        if (userId.isBlank()) kotlinx.coroutines.flow.flowOf(emptyList()) else claimRepository.getClaimsForListingOwner(userId)
    }.stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    val reportedQueue: StateFlow<List<ReportedContent>> = moderationRepository.getReportedContentQueue()
        .stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    val moderationAuditLogs: StateFlow<List<ModerationAudit>> = moderationRepository.getModerationAuditLogs()
        .stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    val registeredUsers: StateFlow<List<User>> = authRepository.getAllRegisteredUsers()
        .stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    @OptIn(ExperimentalCoroutinesApi::class)
    val activeDeviceSessions: StateFlow<List<DeviceSession>> = currentUserState.flatMapLatest { user ->
        val userId = user?.id ?: ""
        if (userId.isBlank()) kotlinx.coroutines.flow.flowOf(emptyList()) else authRepository.getActiveDeviceSessions(userId)
    }.stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    @OptIn(ExperimentalCoroutinesApi::class)
    val savedPosts: StateFlow<List<ItemPost>> = currentUserState.flatMapLatest { user ->
        val userId = user?.id ?: ""
        if (userId.isBlank()) kotlinx.coroutines.flow.flowOf(emptyList()) else itemRepository.getSavedPosts(userId)
    }.stateIn(viewModelScope, SharingStarted.Lazily, emptyList())

    fun login(email: String, pass: String) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            _authError.value = null
            authRepository.login(email, pass)
                .onSuccess { user ->
                    registerDeviceSessionForUser(user)
                }
                .onFailure { _authError.value = it.localizedMessage }
            _isAuthLoading.value = false
        }
    }

    fun register(email: String, pass: String, name: String, collegeEmail: String, studentId: String, role: UserRole) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            _authError.value = null
            authRepository.register(email, pass, name, collegeEmail, studentId, role)
                .onSuccess { user ->
                    registerDeviceSessionForUser(user)
                }
                .onFailure { _authError.value = it.localizedMessage }
            _isAuthLoading.value = false
        }
    }

    private fun registerDeviceSessionForUser(user: User) {
        viewModelScope.launch(dispatchers.io) {
            val deviceId = "dev_" + user.id.takeLast(6)
            val deviceName = "Android Mobile"
            val isAdmin = user.role == UserRole.ADMIN

            val result = authRepository.registerSession(user.id, deviceId, deviceName, isAdmin)
            result.onSuccess { sId ->
                _currentSessionId.value = sId
                _isSessionRevoked.value = false
                startSessionRevocationObserver(user.id, sId)
            }.onFailure { err ->
                _authError.value = err.localizedMessage
                logout()
            }
        }
    }

    private fun startSessionRevocationObserver(userId: String, sessionId: String) {
        sessionObserverJob?.cancel()
        sessionObserverJob = viewModelScope.launch(dispatchers.io) {
            authRepository.observeSessionRevocation(userId, sessionId).collect { isRevoked ->
                if (isRevoked) {
                    _isSessionRevoked.value = true
                    logout()
                }
            }
        }
    }

    fun acknowledgeSessionRevoking() {
        _isSessionRevoked.value = false
    }

    fun updateContactEmail(newContactEmail: String, currentPass: String, onResult: (Boolean, String?) -> Unit) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            val result = authRepository.updateContactEmail(newContactEmail, currentPass)
            _isAuthLoading.value = false
            result.onSuccess {
                onResult(true, "Verification email sent to $newContactEmail. Please verify your new contact email.")
            }.onFailure {
                onResult(false, it.localizedMessage ?: "Failed to update contact email.")
            }
        }
    }

    fun resendVerificationEmail(onComplete: (Boolean, String?) -> Unit) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            val result = authRepository.sendEmailVerification()
            _isAuthLoading.value = false
            result.onSuccess {
                onComplete(true, null)
            }.onFailure {
                onComplete(false, it.localizedMessage)
            }
        }
    }

    fun checkVerificationStatus(onComplete: (Boolean) -> Unit) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            val result = authRepository.checkEmailVerificationStatus()
            _isAuthLoading.value = false
            val isVerified = result.getOrDefault(false)
            onComplete(isVerified)
        }
    }

    fun markNotificationAsRead(notificationId: String) {
        viewModelScope.launch(dispatchers.io) {
            val userId = currentUserState.value?.id ?: return@launch
            notificationRepository.markAsRead(userId, notificationId)
        }
    }

    fun markAllNotificationsAsRead() {
        viewModelScope.launch(dispatchers.io) {
            val userId = currentUserState.value?.id ?: return@launch
            notificationRepository.markAllAsRead(userId)
        }
    }

    fun deleteNotification(notificationId: String) {
        viewModelScope.launch(dispatchers.io) {
            val userId = currentUserState.value?.id ?: return@launch
            notificationRepository.deleteNotification(userId, notificationId)
        }
    }

    fun logout() {
        viewModelScope.launch(dispatchers.io) {
            sessionObserverJob?.cancel()
            authRepository.logout()
        }
    }

    fun resetPassword(email: String, onResult: (Boolean, String?) -> Unit = { _, _ -> }) {
        viewModelScope.launch(dispatchers.io) {
            _isAuthLoading.value = true
            _authError.value = null
            val res = authRepository.resetPassword(email)
            _isAuthLoading.value = false
            res.onSuccess {
                onResult(true, "Password reset instructions sent to your email.")
            }.onFailure {
                _authError.value = it.localizedMessage
                onResult(false, it.localizedMessage)
            }
        }
    }

    fun deleteAccount() {
        viewModelScope.launch(dispatchers.io) {
            authRepository.deleteAccount()
        }
    }

    fun submitClaim(
        itemId: String,
        itemTitle: String,
        verificationAnswer: String,
        proofDetails: String,
        distinctiveFeatures: String = "",
        lostDateAndLocation: String = ""
    ) {
        viewModelScope.launch(dispatchers.io) {
            val user = currentUserState.value ?: return@launch
            val item = itemRepository.getItemPostById(itemId)
            val uploaderId = item?.userId ?: ""
            val resolvedTitle = itemTitle.ifBlank { item?.title ?: "Found Item" }

            val newClaim = Claim(
                id = "claim_${System.currentTimeMillis()}",
                organizationId = user.organizationId.ifBlank { "lpu_main_campus" },
                itemId = itemId,
                itemTitle = resolvedTitle,
                claimantId = user.id,
                claimantName = user.displayName.ifBlank { "Campus Member" },
                claimantContact = user.contactEmail.ifBlank { user.email },
                itemOwnerOrFinderId = uploaderId,
                verificationAnswer = verificationAnswer,
                ownershipProofDetails = proofDetails,
                claimDescription = proofDetails,
                distinctiveFeatures = distinctiveFeatures,
                lostDateAndLocation = lostDateAndLocation,
                status = ClaimStatus.PENDING
            )

            claimRepository.submitClaim(newClaim)
        }
    }

    fun updateClaimStatus(claimId: String, status: ClaimStatus, notes: String) {
        viewModelScope.launch(dispatchers.io) {
            val user = currentUserState.value ?: return@launch
            claimRepository.updateClaimStatus(claimId, status, user.id, notes)
        }
    }

    fun withdrawReport(postId: String) {
        viewModelScope.launch(dispatchers.io) {
            itemRepository.updatePostStatus(postId, com.ssnexora.claimit.domain.model.PostStatus.ARCHIVED)
        }
    }

    fun editReport(post: ItemPost) {
        viewModelScope.launch(dispatchers.io) {
            itemRepository.updateItemPost(post)
        }
    }

    fun confirmItemHandover(claimId: String, isUploader: Boolean, onResult: (Boolean, String?) -> Unit = { _, _ -> }) {
        viewModelScope.launch(dispatchers.io) {
            val user = currentUserState.value ?: return@launch
            val result = claimRepository.confirmItemHandover(claimId, user.id, isUploader)
            result.onSuccess {
                onResult(true, "Handover confirmed successfully!")
            }.onFailure {
                onResult(false, it.localizedMessage ?: "Failed to confirm handover.")
            }
        }
    }

    fun reportItemToAdmin(
        itemId: String,
        title: String,
        reason: ReportReason,
        details: String,
        onResult: (Boolean, String?) -> Unit = { _, _ -> }
    ) {
        viewModelScope.launch(dispatchers.io) {
            val user = currentUserState.value ?: return@launch
            val result = moderationRepository.reportContent(
                reporterId = user.id,
                reporterEmail = user.email,
                targetType = TargetType.ITEM,
                targetId = itemId,
                targetTitleOrName = title,
                reason = reason,
                details = details,
                organizationId = user.organizationId
            )
            result.onSuccess {
                onResult(true, "Report sent to campus administration for review.")
            }.onFailure {
                onResult(false, it.localizedMessage ?: "Failed to submit report.")
            }
        }
    }

    fun adminRemoveListing(
        itemId: String,
        reason: String,
        explanation: String,
        onResult: (Boolean, String?) -> Unit = { _, _ -> }
    ) {
        viewModelScope.launch(dispatchers.io) {
            val admin = currentUserState.value ?: return@launch
            val result = moderationRepository.adminRemoveListing(itemId, admin.id, reason, explanation)
            result.onSuccess {
                onResult(true, "Listing removed globally.")
            }.onFailure {
                onResult(false, it.localizedMessage ?: "Failed to remove listing.")
            }
        }
    }

    fun adminResolveReportWithDecision(
        reportId: String,
        status: ReportStatus,
        decision: String,
        explanation: String
    ) {
        viewModelScope.launch(dispatchers.io) {
            val admin = currentUserState.value ?: return@launch
            moderationRepository.resolveReportWithDecision(reportId, status, admin.id, decision, explanation)
        }
    }

    fun suspendUserAccount(userId: String) {
        viewModelScope.launch(dispatchers.io) {
            authRepository.suspendUserAccount(userId)
        }
    }

    fun unsuspendUserAccount(userId: String) {
        viewModelScope.launch(dispatchers.io) {
            authRepository.unsuspendUserAccount(userId)
        }
    }

    fun revokeDeviceSession(userId: String, sessionId: String) {
        viewModelScope.launch(dispatchers.io) {
            authRepository.revokeSession(userId, sessionId)
        }
    }
}

