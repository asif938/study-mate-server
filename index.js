const express = require('express');
const cors = require('cors');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

// middleware
app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(',') || '*', credentials: true }));
app.use(express.json());

const uri = process.env.MONGO_URI || "mongodb+srv://studymate:9T9Z3S9r0iioyxbi@cluster0.dygd9o6.mongodb.net/?appName=Cluster0";

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

const EXPERIENCE_WEIGHT = {
  Beginner: 1,
  Intermediate: 2,
  Expert: 3,
};

async function run() {
  try {
    await client.connect();
    const db = client.db('studymateDB');
    const partnersCollection = db.collection('partners');
    const requestsCollection = db.collection('requests');

    // Partners APIs
    app.get('/partners/top', async (req, res) => {
      try {
        const limit = Number(req.query.limit) || 3;
        const partners = await partnersCollection
          .find()
          .sort({ rating: -1, partnerCount: -1 })
          .limit(limit)
          .toArray();
        res.send(partners);
      } catch (error) {
        res.status(500).send({ message: 'Failed to load top partners', error: error.message });
      }
    });

    app.get('/partners', async (req, res) => {
      try {
        const {
          search = '',
          studyMode = 'all',
          sort = 'expDesc',
        } = req.query;

        const match = {};

        if (search) {
          const regex = new RegExp(search, 'i');
          match.$or = [
            { name: regex },
            { subject: regex },
            { skills: regex },
            { location: regex },
          ];
        }

        if (studyMode !== 'all') {
          match.studyMode = studyMode;
        }

        const pipeline = [{ $match: match }];

        if (sort === 'expAsc' || sort === 'expDesc') {
          pipeline.push({
            $addFields: {
              experienceRank: {
                $switch: {
                  branches: [
                    { case: { $eq: ['$experienceLevel', 'Beginner'] }, then: 1 },
                    { case: { $eq: ['$experienceLevel', 'Intermediate'] }, then: 2 },
                    { case: { $eq: ['$experienceLevel', 'Expert'] }, then: 3 },
                  ],
                  default: 0,
                },
              },
            },
          });
          pipeline.push({ $sort: { experienceRank: sort === 'expAsc' ? 1 : -1, createdAt: -1 } });
        } else if (sort === 'rating') {
          pipeline.push({ $sort: { rating: -1, partnerCount: -1 } });
        } else {
          pipeline.push({ $sort: { createdAt: -1 } });
        }

        const partners = await partnersCollection.aggregate(pipeline).toArray();
        res.send(partners);
      } catch (error) {
        res.status(500).send({ message: 'Failed to load partners', error: error.message });
      }
    });

    app.get('/partners/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const partner = await partnersCollection.findOne({ _id: new ObjectId(id) });
        if (!partner) {
          return res.status(404).send({ message: 'Partner not found' });
        }
        res.send(partner);
      } catch (error) {
        res.status(500).send({ message: 'Failed to fetch partner', error: error.message });
      }
    });

    app.post('/partners', async (req, res) => {
      try {
        const partnerData = req.body;
        if (!partnerData?.email) {
          return res.status(400).send({ message: 'Email is required' });
        }
        partnerData.createdAt = new Date();
        partnerData.experienceRank = EXPERIENCE_WEIGHT[partnerData.experienceLevel] || 0;

        const result = await partnersCollection.insertOne(partnerData);
        res.status(201).send(result);
      } catch (error) {
        res.status(500).send({ message: 'Failed to create partner profile', error: error.message });
      }
    });

    // Connection requests APIs
    app.post('/requests', async (req, res) => {
      try {
        const payload = req.body;
        const { partnerId, requesterEmail } = payload;

        if (!partnerId || !requesterEmail) {
          return res.status(400).send({ message: 'partnerId and requesterEmail are required' });
        }

        const partnerObjectId = new ObjectId(partnerId);

        const existingRequest = await requestsCollection.findOne({
          partnerId: partnerObjectId,
          requesterEmail,
        });

        if (existingRequest) {
          return res.status(409).send({ message: 'You have already sent a request to this partner.' });
        }

        payload.partnerId = partnerObjectId;
        payload.createdAt = new Date();
        payload.status = 'Pending';

        const requestResult = await requestsCollection.insertOne(payload);
        await partnersCollection.updateOne(
          { _id: partnerObjectId },
          { $inc: { partnerCount: 1 } },
        );

        res.status(201).send({ message: 'Partner request sent successfully', requestId: requestResult.insertedId });
      } catch (error) {
        res.status(500).send({ message: 'Failed to send request', error: error.message });
      }
    });

    app.get('/requests', async (req, res) => {
      try {
        const { email } = req.query;
        if (!email) {
          return res.status(400).send({ message: 'Requester email is required' });
        }
        const requests = await requestsCollection
          .find({ requesterEmail: email })
          .sort({ createdAt: -1 })
          .toArray();
        res.send(requests);
      } catch (error) {
        res.status(500).send({ message: 'Failed to fetch requests', error: error.message });
      }
    });

    app.patch('/requests/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const { message } = req.body;
        const updateDoc = {};
        if (message !== undefined) {
          updateDoc.message = message;
        }

        if (!Object.keys(updateDoc).length) {
          return res.status(400).send({ message: 'No fields provided for update' });
        }

        const result = await requestsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updateDoc, $currentDate: { updatedAt: true } },
        );

        if (!result.matchedCount) {
          return res.status(404).send({ message: 'Request not found' });
        }

        res.send({ message: 'Request updated successfully' });
      } catch (error) {
        res.status(500).send({ message: 'Failed to update request', error: error.message });
      }
    });

    app.delete('/requests/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const result = await requestsCollection.deleteOne({ _id: new ObjectId(id) });
        if (!result.deletedCount) {
          return res.status(404).send({ message: 'Request not found' });
        }
        res.send({ message: 'Request deleted successfully' });
      } catch (error) {
        res.status(500).send({ message: 'Failed to delete request', error: error.message });
      }
    });

    app.get('/', (req, res) => {
      res.send('StudyMate server is running');
    });

    console.log('MongoDB connected and routes ready.');
  } catch (error) {
    console.error('Failed to start server', error);
  }
}

run().catch(console.dir);

app.listen(port, () => {
  console.log(`StudyMate server is running on port ${port}`);
});