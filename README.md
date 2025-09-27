# PDF Export Orchestrator Lambda

AWS Lambda function that orchestrates PDF document export processing for the eDiscovery platform.

## Overview

This Lambda function serves as the entry point for PDF export requests. It validates requests, fetches data from Supabase, creates job tracking records in DynamoDB, and queues processing jobs to SQS for asynchronous PDF generation.

## Architecture

```
Client Request → API Gateway → Lambda Orchestrator → SQS Queue
                                    ↓
                              DynamoDB (Job Tracking)
                                    ↓
                              Supabase (Notifications)
```

## Features

- **Request Validation**: Validates required fields and export types
- **Data Fetching**: Retrieves case and user data from Supabase
- **Job Tracking**: Creates tracking records in DynamoDB
- **Async Processing**: Queues jobs to SQS for background processing
- **Notifications**: Creates in-app notifications for users
- **Error Handling**: Comprehensive error handling with job status updates

## Supported Export Types

- `CJD_301`: CJD 301 Form export
- `SHORT_FORM_FINANCIAL`: Short Form Financial Document export

## Prerequisites

- Node.js 18.x or higher
- AWS Account with Lambda, DynamoDB, and SQS configured
- Supabase project with proper schema

## Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd pdf-export-orchestrator
```

2. Install dependencies:
```bash
npm install
```

3. Configure environment variables (see `.env.example`)

## Deployment

### Manual Deployment

1. Create deployment package:
```bash
zip -r lambda-deployment.zip orchestrator.js package.json node_modules/
```

2. Upload to AWS Lambda:
   - Create new Lambda function in AWS Console
   - Upload the zip file
   - Set handler to: `orchestrator.handler`
   - Configure environment variables

### Environment Variables

Required environment variables for Lambda:

- `SUPABASE_URL`: Your Supabase project URL
- `SUPABASE_SERVICE_KEY`: Supabase service role key
- `PROCESSING_QUEUE_URL`: SQS queue URL for processing jobs
- `JOBS_TABLE_NAME`: DynamoDB table name for job tracking
- `TEMPLATE_BUCKET`: S3 bucket for PDF templates
- `OUTPUT_BUCKET`: S3 bucket for generated PDFs
- `AWS_REGION`: AWS region (default: us-east-1)

## IAM Permissions

The Lambda execution role needs the following permissions:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:PutItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "arn:aws:dynamodb:*:*:table/export-jobs-tracking"
    },
    {
      "Effect": "Allow",
      "Action": [
        "sqs:SendMessage"
      ],
      "Resource": "arn:aws:sqs:*:*:*"
    }
  ]
}
```

## API Usage

### Request Format

```json
{
  "caseId": "case-uuid",
  "userId": "user-uuid",
  "exportType": "CJD_301"
}
```

### Success Response

```json
{
  "success": true,
  "jobId": "job-uuid",
  "message": "Export initiated successfully",
  "estimatedTime": "2-3 minutes"
}
```

### Error Response

```json
{
  "success": false,
  "error": "Error message",
  "jobId": "job-uuid"
}
```

## Database Schema

This function expects the following Supabase schema:

### Cases Table
- `id`: UUID primary key
- `caseNumber`: Unique case identifier
- `title`: Case title
- `cjd_301_l_export`: JSON data for CJD 301 form
- `userId`: Foreign key to users table

### Users Table
- `id`: UUID primary key
- `email`: User email address
- `name`: User display name

### Notifications Table
- `userId`: Foreign key to users
- `type`: Notification type enum
- `title`: Notification title
- `message`: Notification message
- `data`: JSON metadata
- `read`: Boolean read status

## Development

### Local Testing

Create a test event:

```json
{
  "caseId": "test-case-id",
  "userId": "test-user-id",
  "exportType": "CJD_301"
}
```

### Adding New Export Types

1. Add configuration to `EXPORT_TYPES` object in `orchestrator.js`
2. Specify template path, data field, and display name
3. Ensure corresponding data field exists in cases table

## Error Handling

The function includes comprehensive error handling:

- Input validation errors (400)
- Database connection errors
- Missing data errors
- Permission errors
- All errors update job status in DynamoDB

## Monitoring

Monitor function performance through:

- AWS CloudWatch Logs
- DynamoDB job tracking table
- SQS queue metrics
- Lambda function metrics

## Support

For issues or questions, please open an issue in the repository.

## License

[Specify your license]