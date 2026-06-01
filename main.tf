terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region                      = "us-east-1"
  access_key                  = "mock"
  secret_key                  = "mock"
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true
  s3_use_path_style           = true 
  skip_region_validation      = true

  endpoints {
    s3       = "http://127.0.0.1:4566"
    sqs      = "http://127.0.0.1:4566"
    lambda   = "http://127.0.0.1:4566"
    dynamodb = "http://127.0.0.1:4566" # Bổ sung thêm cổng DB
  }
}

# 1. Dead Letter Queue
resource "aws_sqs_queue" "image_dlq" {
  name = "image-processing-dlq"
}

# 2. SQS Queue chính
resource "aws_sqs_queue" "image_queue" {
  name = "image-processing-queue"
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.image_dlq.arn
    maxReceiveCount     = 3
  })
}

# 3. Bucket A (Input)
resource "aws_s3_bucket" "bucket_input" {
  bucket = "image-input-bucket"
}

# 4. Bucket B (Output)
resource "aws_s3_bucket" "bucket_output" {
  bucket = "image-output-bucket"
}

# 5. BẢNG DYNAMODB LƯU METADATA (Yêu cầu đồ án)
resource "aws_dynamodb_table" "image_metadata" {
  name         = "ImageMetadata"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "ImageId"

  attribute {
    name = "ImageId"
    type = "S"
  }
}

# Cấu hình S3 Notification sang SQS
resource "aws_s3_bucket_notification" "bucket_notification" {
  bucket = aws_s3_bucket.bucket_input.id
  queue {
    queue_arn     = aws_sqs_queue.image_queue.arn
    events        = ["s3:ObjectCreated:*"]
  }
}

# Quyền S3 gửi tin nhắn SQS
resource "aws_sqs_queue_policy" "sqs_policy" {
  queue_url = aws_sqs_queue.image_queue.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.image_queue.arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_s3_bucket.bucket_input.arn } }
    }]
  })
}