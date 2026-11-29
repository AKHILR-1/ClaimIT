package com.ssnexora.claimit.domain.repository

import android.graphics.Bitmap
import com.ssnexora.claimit.domain.model.ItemCategory
import com.ssnexora.claimit.domain.model.ItemPost
import com.ssnexora.claimit.domain.model.ItemType
import com.ssnexora.claimit.domain.model.PostStatus
import kotlinx.coroutines.flow.Flow

interface ItemRepository {
    suspend fun uploadImage(bitmap: Bitmap): Result<ImageUploadResult>
    suspend fun createItemPost(post: ItemPost): Result<String>
    suspend fun updateItemPost(post: ItemPost): Result<Unit>
    suspend fun getItemPostById(id: String): ItemPost?
    fun getAllItemPosts(): Flow<List<ItemPost>>
    fun getRecentItemPosts(
        type: ItemType? = null,
        category: ItemCategory? = null,
        searchQuery: String = "",
        status: PostStatus? = PostStatus.ACTIVE,
        organizationId: String = "lpu_main_campus"
    ): Flow<List<ItemPost>>
    fun getPostsByUser(userId: String): Flow<List<ItemPost>>
    suspend fun updatePostStatus(id: String, status: PostStatus): Boolean
    suspend fun deletePost(id: String): Boolean
    suspend fun toggleSavePost(userId: String, postId: String): Boolean
    fun getSavedPosts(userId: String): Flow<List<ItemPost>>
    suspend fun refreshItems(): Result<Unit>
}

