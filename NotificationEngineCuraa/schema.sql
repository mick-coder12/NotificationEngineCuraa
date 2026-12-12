CREATE DATABASE IF NOT EXISTS notification_engine;
USE notification_engine;

CREATE TABLE IF NOT EXISTS notifications (
    id CHAR(36) PRIMARY KEY,
    recipient VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    primary_channel ENUM('EMAIL', 'SMS') NOT NULL,
    fallback_channel ENUM('EMAIL', 'SMS') NULL,
    status ENUM('SCHEDULED', 'PROCESSING', 'DELIVERED', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
    scheduled_at DATETIME(3) NOT NULL,
    bullmq_job_id VARCHAR(100) NULL,
    delivered_channel ENUM('EMAIL', 'SMS') NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_status_scheduled (status, scheduled_at),
    INDEX idx_created_at (created_at)
);

CREATE TABLE IF NOT EXISTS delivery_attempts (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    notification_id CHAR(36) NOT NULL,
    channel ENUM('EMAIL', 'SMS') NOT NULL,
    attempt_number INT NOT NULL,
    status ENUM('SUCCESS', 'FAILED') NOT NULL,
    latency_ms INT NOT NULL,
    error_message VARCHAR(500) NULL,
    attempted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_attempts_notification
      FOREIGN KEY (notification_id) REFERENCES notifications(id)
      ON DELETE CASCADE,
    INDEX idx_notification_attempt (notification_id, attempt_number)
);