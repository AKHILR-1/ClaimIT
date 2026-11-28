package com.example.claimit.data.repository

import android.graphics.Bitmap
import android.util.Base64
import com.example.claimit.domain.repository.ImageStorageRepository
import com.example.claimit.domain.repository.ImageUploadResult
import java.io.ByteArrayOutputStream

class ImageStorageRepositoryImpl(
    private val googleDriveUploader: GoogleDriveUploader = GoogleDriveUploader()
) : ImageStorageRepository {

    override suspend fun uploadImage(
        bitmap: Bitmap,
        onProgress: ((Long, Long) -> Unit)?
    ): Result<ImageUploadResult> {
        val result = googleDriveUploader.uploadImage(bitmap)
        if (result.isSuccess) {
            val driveRes = result.getOrThrow()
            return Result.success(
                ImageUploadResult(
                    imageUrl = "drive:${driveRes.fileId}",
                    fileId = driveRes.fileId
                )
            )
        }

        // Fallback: Compress bitmap to Base64 data URI for instant offline/demo storage
        return try {
            val baos = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 60, baos)
            val base64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
            val dataUri = "data:image/jpeg;base64,$base64"
            Result.success(
                ImageUploadResult(
                    imageUrl = dataUri,
                    fileId = "local_${System.currentTimeMillis()}"
                )
            )
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    override suspend fun getImage(fileId: String): Result<Bitmap> {
        return googleDriveUploader.getImage(fileId)
    }
}
