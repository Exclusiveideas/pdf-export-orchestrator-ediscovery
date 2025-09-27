// orchestrator.js
const AWS = require('aws-sdk');
const { createClient } = require('@supabase/supabase-js');
const { v4: uuidv4 } = require('uuid');

// Initialize AWS services
const lambda = new AWS.Lambda();
const sqs = new AWS.SQS();
const dynamodb = new AWS.DynamoDB.DocumentClient();

// Initialize Supabase
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

// Export type configuration
const EXPORT_TYPES = {
  'CJD_301': {
    template: 'templates/CJD-301-template.pdf',
    dataField: 'cjd_301_l_export',
    emailTemplate: 'cjd_301_complete',
    displayName: 'CJD 301 Form'
  },
  'SHORT_FORM_FINANCIAL': {
    template: 'templates/short-form-financial-template.pdf',
    dataField: 'financial_form',
    emailTemplate: 'financial_complete',
    displayName: 'Short Form Financial Document'
  }
  // Add more export types here as needed
};

exports.handler = async (event) => {
  console.log('Received event:', JSON.stringify(event));

  // Parse the request body
  let requestData;
  try {
    // Handle both direct invocation and API Gateway events
    requestData = event.body ? JSON.parse(event.body) : event;
  } catch (error) {
    return {
      statusCode: 400,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        success: false,
        error: 'Invalid request format'
      })
    };
  }

  const { caseId, userId, exportType } = requestData;

  // Validate required fields
  if (!caseId || !userId || !exportType) {
    return {
      statusCode: 400,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        success: false,
        error: 'Missing required fields: caseId, userId, or exportType'
      })
    };
  }

  const jobId = uuidv4();
  console.log(`Processing export job ${jobId} for user ${userId}, case ${caseId}, type ${exportType}`);

  try {
    // Validate export type
    if (!EXPORT_TYPES[exportType]) {
      throw new Error(`Invalid export type: ${exportType}`);
    }

    const exportConfig = EXPORT_TYPES[exportType];

    // Step 1: Fetch case data from Supabase
    console.log('Fetching case data from Supabase...');
    const { data: caseData, error: caseError } = await supabase
      .from('cases')
      .select(`
        id,
        caseNumber,
        title,
        ${exportConfig.dataField}
      `)
      .eq('id', caseId)
      .single();

    if (caseError) {
      console.error('Supabase case error:', caseError);
      throw new Error(`Failed to fetch case data: ${caseError.message}`);
    }

    if (!caseData) {
      throw new Error(`Case not found with ID: ${caseId}`);
    }

    // Validate that the form data exists
    if (!caseData[exportConfig.dataField]) {
      throw new Error(`No ${exportConfig.displayName} data found for this case`);
    }

    // Step 2: Fetch user data for notifications
    console.log('Fetching user data from Supabase...');
    const { data: userData, error: userError } = await supabase
      .from('users')
      .select('id, email, name')
      .eq('id', userId)
      .single();

    if (userError) {
      console.error('Supabase user error:', userError);
      throw new Error(`Failed to fetch user data: ${userError.message}`);
    }

    if (!userData || !userData.email) {
      throw new Error(`User not found or missing email: ${userId}`);
    }

    // Step 3: Create job tracking record in DynamoDB
    console.log('Creating job tracking record...');
    const jobRecord = {
      jobId,
      userId,
      caseId,
      exportType,
      status: 'INITIATED',
      createdAt: new Date().toISOString(),
      userEmail: userData.email,
      userName: userData.name || 'User',
      caseNumber: caseData.caseNumber,
      caseTitle: caseData.title
    };

    await dynamodb.put({
      TableName: process.env.JOBS_TABLE_NAME || 'export-jobs-tracking',
      Item: jobRecord
    }).promise();

    // Step 4: Prepare the job payload for SQS
    const jobPayload = {
      jobId,
      exportType,
      exportConfig: {
        template: exportConfig.template,
        emailTemplate: exportConfig.emailTemplate,
        displayName: exportConfig.displayName
      },
      formData: caseData[exportConfig.dataField],
      caseDetails: {
        id: caseData.id,
        caseNumber: caseData.caseNumber,
        title: caseData.title
      },
      user: {
        id: userData.id,
        email: userData.email,
        name: userData.name || userData.email
      }
    };

    // Step 5: Send message to SQS for async processing
    console.log('Sending job to SQS queue...');
    await sqs.sendMessage({
      QueueUrl: process.env.PROCESSING_QUEUE_URL,
      MessageBody: JSON.stringify(jobPayload),
      MessageAttributes: {
        exportType: {
          DataType: 'String',
          StringValue: exportType
        },
        jobId: {
          DataType: 'String',
          StringValue: jobId
        }
      }
    }).promise();

    // Step 6: Create initial in-app notification
    console.log('Creating in-app notification...');
    const { error: notificationError } = await supabase
      .from('notifications')
      .insert({
        userId: userId,
        type: 'EXPORT_INITIATED',
        title: `${exportConfig.displayName} Export Started`,
        message: `Your document export for case ${caseData.caseNumber} is being processed.`,
        data: {
          jobId,
          caseId,
          exportType,
          status: 'processing'
        },
        read: false,
        createdAt: new Date().toISOString()
      });

    if (notificationError) {
      console.warn('Failed to create notification:', notificationError);
      // Don't fail the whole process for notification failure
    }

    // Return success response
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        success: true,
        jobId,
        message: 'Export initiated successfully',
        estimatedTime: '2-3 minutes'
      })
    };

  } catch (error) {
    console.error('Orchestrator error:', error);

    // Try to update job status to failed
    try {
      await dynamodb.update({
        TableName: process.env.JOBS_TABLE_NAME || 'export-jobs-tracking',
        Key: { jobId },
        UpdateExpression: 'SET #status = :status, #error = :error, updatedAt = :updatedAt',
        ExpressionAttributeNames: {
          '#status': 'status',
          '#error': 'error'
        },
        ExpressionAttributeValues: {
          ':status': 'FAILED',
          ':error': error.message,
          ':updatedAt': new Date().toISOString()
        }
      }).promise();
    } catch (updateError) {
      console.error('Failed to update job status:', updateError);
    }

    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        success: false,
        error: error.message,
        jobId: jobId
      })
    };
  }
};